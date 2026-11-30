/*
 * SMART PARKING — прошивка для ОБОХ плат (піни вибираються автоматично)
 *
 *   ESP32-S3    → ліва сторона: P1, P2, P3  (TFT ILI9341 + 74HC595 + шлагбаум ВИЇЗДУ)
 *   ESP32-WROOM → права сторона: P4, P5, P6 (74HC595 або світлодіоди напряму + шлагбаум В'ЇЗДУ)
 *
 * Сервер (Vercel + Upstash Redis):
 *   POST /api/parking/update   {"spots":{"P1":true,"P2":false,"P3":false}}
 *   відповідь                  {"status":"ok","reserved":["P3"]}
 *
 * Зв'язок між платами (UART, дроти навхрест + спільний GND):
 *   S3 GPIO17 (TX) → WROOM GPIO16 (RX),  WROOM GPIO17 (TX) → S3 GPIO18 (RX)
 *   WROOM двічі на секунду шле S3 стан P4/P5/P6 → TFT на S3 показує всі 6 місць.
 *   Якщо дріт відійшов — S3 бере стан P4/P5/P6 із відповіді сервера (із затримкою до 45 с).
 *
 * Шлагбауми (серво): завжди закриті. Плата раз на 2 с питає сервер
 *   GET /api/parking/barrier?gate=exit   (S3)  /  ?gate=entry   (WROOM)
 *   відповідь {"open":true} → шлагбаум відкривається на OPEN_TIME_MS і сам закривається.
 *   Якщо на сервері ще немає /barrier (404) — плата питає рідко і нічого не робить.
 *
 * Індикація місця:
 *   зелений LED / FREE          — вільне
 *   червоний LED / BUSY         — зайняте
 *   червоний БЛИМАЄ / RSRV      — заброньоване через сайт
 *
 * Бібліотеки: ESP32Servo; для S3 ще Adafruit ILI9341 + Adafruit GFX Library
 * Плата в Arduino IDE: «ESP32S3 Dev Module» або «ESP32 Dev Module»
 * Serial Monitor 115200: o — серво 90°, c — серво 0° (ручна перевірка), b — імітація команди «відкрити»
 */

#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ESP32Servo.h>

// WROOM: true — світлодіоди через 74HC595 (DS 23, SH_CP 18, ST_CP 19), false — напряму на піни
#define WROOM_USE_595 true

#if defined(CONFIG_IDF_TARGET_ESP32S3)
  #define BOARD_S3 1
  #include <SPI.h>
  #include <Adafruit_GFX.h>
  #include <Adafruit_ILI9341.h>
#else
  #define BOARD_S3 0
#endif
#define USE_595 (BOARD_S3 || WROOM_USE_595)

// =================== НАЛАШТУВАННЯ ===================
const bool USE_WIFI = true;                           // false — без Wi-Fi (для діагностики датчиків)
// Wi-Fi (мережа 2.4 ГГц з інтернетом): назва і пароль — у файлі secrets.h поруч зі скетчем.
// secrets.h НЕ потрапляє в git. Скопіюйте secrets.example.h → secrets.h і впишіть свої дані.
#include "secrets.h"
const char *SERVER_URL = "https://smartparking-cyan.vercel.app/api/parking/update";

const int OCCUPIED_CM   = 15;    // ближче — зайнято
const int HYSTERESIS_CM = 3;     // щоб стан не «тремтів» на межі

// Стан надсилається одразу при зміні + раз на 25 с: сервер вважає плату онлайн 60 с,
// тож навіть один втрачений запит не дає статусу «Офлайн» на сайті.
// Із відповіддю плата дізнається про броні (≤ 25 с). Не залишайте плати увімкненими
// цілодобово на весь місяць: безкоштовний Upstash — 500 тис. команд/міс.
const unsigned long SEND_PERIOD_MS = 25000;
const unsigned long PING_GAP_MS    = 70;

// Шлагбаум
const char *BARRIER_URL = "https://smartparking-cyan.vercel.app/api/parking/barrier";
const unsigned long BARRIER_POLL_MS = 2000;      // як часто питати сервер, чи треба відкрити
const unsigned long BARRIER_IDLE_POLL_MS = 30000; // якщо на сервері ще немає /barrier (404)
const int SERVO_CLOSED = 0;                       // кут «закрито»
const int SERVO_OPEN   = 90;                      // кут «відкрито»
const unsigned long OPEN_TIME_MS = 8000;          // скільки тримати відкритим
const unsigned long SERVO_MOVE_MS = 800;          // після руху сигнал серво вимикається:
                                                  // серво не тримає позицію під струмом,
                                                  // не дрижить і не просаджує живлення плати   // пауза між пінгами (HC-SR04 потребує ≥ 60 мс)

// =================== ПІНИ ===================
const int NUM_SPOTS = 3;
#if BOARD_S3
  const char *BOARD_NAME = "ESP32-S3";
  const char *SPOT_NAMES[NUM_SPOTS] = {"P1", "P2", "P3"};
  const int TRIG[NUM_SPOTS] = {4, 6, 15};
  const int ECHO[NUM_SPOTS] = {5, 7, 16};
  const int SR_DATA = 10, SR_CLOCK = 11, SR_LATCH = 12;   // 74HC595: Q0/Q1 — місце 1 (зел./черв.), Q2/Q3, Q4/Q5
  const int TFT_CS = 1, TFT_DC = 2, TFT_RST = 47, TFT_MOSI = 13, TFT_SCK = 14;
  const int SERVO_PIN = 21;
  const int LINK_RX = 18, LINK_TX = 17;                   // UART до WROOM
  const char *GATE = "exit";                              // шлагбаум виїзду
  const char *REMOTE_NAMES[NUM_SPOTS] = {"P4", "P5", "P6"};  // місця WROOM — для дисплея
#else
  const char *BOARD_NAME = "ESP32-WROOM";
  const char *SPOT_NAMES[NUM_SPOTS] = {"P4", "P5", "P6"};
  const int TRIG[NUM_SPOTS] = {25, 26, 27};
  const int ECHO[NUM_SPOTS] = {34, 35, 32};
  #if WROOM_USE_595
  const int SR_DATA = 23, SR_CLOCK = 18, SR_LATCH = 19;   // 74HC595: Q0/Q1 — P4 (зел./черв.), Q2/Q3 — P5, Q4/Q5 — P6
  #else
  const int LED_GREEN[NUM_SPOTS] = {13, 18, 23};          // кожен LED через 220 Ом на GND
  const int LED_RED[NUM_SPOTS]   = {14, 19, 33};
  #endif
  const int SERVO_PIN = 4;
  const int LINK_RX = 16, LINK_TX = 17;                   // UART до S3
  const char *GATE = "entry";                             // шлагбаум в'їзду
#endif

// =================== СТАН ===================
#if BOARD_S3
Adafruit_ILI9341 tft(&SPI, TFT_DC, TFT_CS, TFT_RST);
#endif
Servo barrier;

long distances[NUM_SPOTS] = {};
bool occupied[NUM_SPOTS] = {};
bool sensorError[NUM_SPOTS] = {};
bool sensorStuck[NUM_SPOTS] = {};
long history[NUM_SPOTS][3];          // 3 останні заміри кожного датчика
int  histIdx[NUM_SPOTS] = {};
int  nextSensor = 0;
unsigned long lastPing = 0, lastDebug = 0, lastBlink = 0;
bool blinkOn = false;

// Стан місць WROOM P4/P5/P6 (лише S3 — для дисплея): 'F' вільне, 'O' зайняте, 'R' бронь, '?' невідомо
#if BOARD_S3
char linkState[NUM_SPOTS] = {'?', '?', '?'};
unsigned long lastLinkRx = 0;
volatile char webState[NUM_SPOTS] = {'?', '?', '?'};   // запасне джерело — відповідь сервера
volatile unsigned long lastWebRx = 0;
const unsigned long LINK_TIMEOUT_MS = 3000;
#endif
unsigned long lastLinkTx = 0;

// Шлагбаум
volatile bool openRequest = false;   // мережеве завдання ставить, loop() виконує
unsigned long servoDetachAt = 0;     // коли зняти сигнал із серво (0 — не треба)

// Повернути серво: підключити сигнал, задати кут, через SERVO_MOVE_MS відключити
void moveServo(int angle)
{
  if (!barrier.attached()) barrier.attach(SERVO_PIN, 500, 2400);
  barrier.write(angle);
  servoDetachAt = millis() + SERVO_MOVE_MS;
}
bool barrierOpen = false;
unsigned long barrierOpenedAt = 0;

// Спільне з мережевим завданням (інше ядро)
portMUX_TYPE stateMux = portMUX_INITIALIZER_UNLOCKED;
volatile bool needSend = true;
volatile bool reservedFlag[NUM_SPOTS] = {};   // що сервер повідомив про броні
volatile int lastHttpCode = 0;
int shownHttpCode = -999;
bool wifiShown = false;

// =================== СВІТЛОДІОДИ ===================
// вільне — зелений; зайняте — червоний; заброньоване — червоний блимає
void updateLeds()
{
#if USE_595
  uint8_t bits = 0;
  for (int i = 0; i < NUM_SPOTS; i++)
  {
    if (occupied[i])             bitSet(bits, i * 2 + 1);
    else if (reservedFlag[i])  { if (blinkOn) bitSet(bits, i * 2 + 1); }
    else                         bitSet(bits, i * 2);
  }
  digitalWrite(SR_LATCH, LOW);
  shiftOut(SR_DATA, SR_CLOCK, MSBFIRST, bits);
  digitalWrite(SR_LATCH, HIGH);
#else
  for (int i = 0; i < NUM_SPOTS; i++)
  {
    bool red   = occupied[i] || (reservedFlag[i] && blinkOn);
    bool green = !occupied[i] && !reservedFlag[i];
    digitalWrite(LED_RED[i], red);
    digitalWrite(LED_GREEN[i], green);
  }
#endif
}

// =================== HC-SR04 ===================
// Повертає: відстань у см; 999 — відлуння немає (вільно); -1 — завада; -2 — датчик «завис»
long measureOnce(int trig, int echo)
{
  if (digitalRead(echo) == HIGH) return -2;   // ECHO досі HIGH — модуль завис
  digitalWrite(trig, LOW);  delayMicroseconds(2);
  digitalWrite(trig, HIGH); delayMicroseconds(10);
  digitalWrite(trig, LOW);
  unsigned long us = pulseIn(echo, HIGH, 30000UL);
  if (us == 0) return 999;
  long cm = (long)(us * 0.0343 / 2.0);
  return cm < 2 ? -1 : cm;
}

long median3(long a, long b, long c)
{
  return max(min(a, b), min(max(a, b), c));
}

// Один пінг одного датчика за виклик; датчики по черзі
void pollNextSensor()
{
  int i = nextSensor;
  nextSensor = (nextSensor + 1) % NUM_SPOTS;

  long d = measureOnce(TRIG[i], ECHO[i]);
  sensorStuck[i] = (d == -2);
  if (d == -2)
  {
    static unsigned long lastWarn = 0;
    if (millis() - lastWarn > 3000)
    {
      lastWarn = millis();
      Serial.printf("%s: датчик завис (ECHO постійно HIGH) — перевір живлення/контакти\n", SPOT_NAMES[i]);
    }
    // «розморожування»: коротко притягуємо ECHO до землі
    pinMode(ECHO[i], OUTPUT);
    digitalWrite(ECHO[i], LOW);
    delay(5);
    pinMode(ECHO[i], INPUT);
    return;
  }

  history[i][histIdx[i]] = d;
  histIdx[i] = (histIdx[i] + 1) % 3;
  long m = median3(history[i][0], history[i][1], history[i][2]);

  distances[i] = m;
  sensorError[i] = m < 0;
  if (m < 0) return;

  bool now = occupied[i];
  if (!occupied[i] && m < OCCUPIED_CM) now = true;
  if (occupied[i] && m > OCCUPIED_CM + HYSTERESIS_CM) now = false;
  if (now != occupied[i])
  {
    portENTER_CRITICAL(&stateMux);
    occupied[i] = now;
    needSend = true;
    portEXIT_CRITICAL(&stateMux);
    Serial.printf("%s: %s (%ld cm)\n", SPOT_NAMES[i], now ? "ЗАЙНЯТО" : "ВІЛЬНО", m);
    updateLeds();
  }
}

// =================== TFT (лише S3) ===================
// Екран 320×240, як карта на сайті: зліва P1/P2/P3 (свої), справа P4/P5/P6 (WROOM)
#if BOARD_S3
const int ROW_Y[NUM_SPOTS] = {48, 94, 140};

char localState(int i)
{
  return occupied[i] ? 'O' : (reservedFlag[i] ? 'R' : 'F');
}

// звідки брати стан місця WROOM: UART (якщо свіжий) → сервер → невідомо
char remoteState(int i, const char **src)
{
  if (lastLinkRx && millis() - lastLinkRx < LINK_TIMEOUT_MS) { *src = "link"; return linkState[i]; }
  if (lastWebRx && millis() - lastWebRx < 120000)           { *src = "web";  return webState[i]; }
  *src = "no data";
  return '?';
}

void drawBadge(int x, int y, char st)
{
  uint16_t color = st == 'O' ? ILI9341_RED : st == 'R' ? ILI9341_ORANGE
                 : st == 'F' ? ILI9341_GREEN : ILI9341_DARKGREY;
  const char *label = st == 'O' ? "BUSY" : st == 'R' ? "RSRV" : st == 'F' ? "FREE" : " ?? ";
  tft.fillRoundRect(x, y - 6, 80, 28, 6, color);
  tft.setTextSize(2);
  tft.setTextColor(ILI9341_BLACK);
  tft.setCursor(x + 16, y);
  tft.print(label);
}

void drawStatic()
{
  tft.fillScreen(ILI9341_BLACK);
  tft.setTextSize(2);
  tft.setTextColor(ILI9341_WHITE);
  tft.setCursor(8, 8);
  tft.print("SMART PARKING");
  tft.drawFastHLine(0, 30, 320, ILI9341_DARKGREY);
  tft.drawFastVLine(160, 34, 148, ILI9341_DARKGREY);
  for (int i = 0; i < NUM_SPOTS; i++)
  {
    tft.setTextSize(2);
    tft.setTextColor(ILI9341_WHITE);
    tft.setCursor(8, ROW_Y[i]);
    tft.print(SPOT_NAMES[i]);
    tft.setCursor(168, ROW_Y[i]);
    tft.print(REMOTE_NAMES[i]);
  }
  tft.drawFastHLine(0, 185, 320, ILI9341_DARKGREY);
}

void drawSpots()
{
  static char shownLocal[NUM_SPOTS] = {0, 0, 0};
  static char shownRemote[NUM_SPOTS] = {0, 0, 0};
  static int shownFree = -1;

  int freeCount = 0;
  for (int i = 0; i < NUM_SPOTS; i++)
  {
    int y = ROW_Y[i];

    // своє місце: відстань + стан
    char st = localState(i);
    if (st == 'F') freeCount++;
    if (st != shownLocal[i]) { shownLocal[i] = st; drawBadge(70, y, st); }

    // місце WROOM (P4/P5/P6): стан + джерело
    const char *src;
    char rs = remoteState(i, &src);
    if (rs == 'F') freeCount++;
    if (rs != shownRemote[i]) { shownRemote[i] = rs; drawBadge(230, y, rs); }
  }

  if (freeCount != shownFree)
  {
    shownFree = freeCount;
    tft.setTextSize(2);
    tft.setTextColor(ILI9341_GREEN, ILI9341_BLACK);
    tft.setCursor(196, 8);
    tft.printf("Free %d/6", freeCount);
  }
}

void drawNet()
{
  String s;
  uint16_t color;
  if (!USE_WIFI || WiFi.status() != WL_CONNECTED) { s = "Server: no WiFi";                     color = ILI9341_LIGHTGREY; }
  else if (lastHttpCode == 200)                   { s = "Server: OK";                          color = ILI9341_GREEN; }
  else if (lastHttpCode == 0)                     { s = "Server: connecting";                  color = ILI9341_LIGHTGREY; }
  else                                            { s = "Server: error " + String(lastHttpCode); color = ILI9341_RED; }
  while (s.length() < 25) s += ' ';
  tft.setTextSize(2);
  tft.setTextColor(color, ILI9341_BLACK);
  tft.setCursor(8, 200);
  tft.print(s);
}
#else
void drawSpots() {}
void drawNet() {}
#endif

// =================== ЗВ'ЯЗОК МІЖ ПЛАТАМИ (UART) ===================
// Рядок: "ST P4:O P5:F P6:R\n"  (F — вільне, O — зайняте, R — бронь)
void linkSend()
{
  String line = "ST";
  for (int i = 0; i < NUM_SPOTS; i++)
  {
    char st = occupied[i] ? 'O' : (reservedFlag[i] ? 'R' : 'F');
    line += String(" ") + SPOT_NAMES[i] + ":" + st;
  }
  Serial1.println(line);
}

#if BOARD_S3
void linkReceive()
{
  static String buf;
  while (Serial1.available())
  {
    char c = Serial1.read();
    if (c == '\n')
    {
      buf.trim();
      if (buf.startsWith("ST"))
      {
        bool any = false;
        for (int i = 0; i < NUM_SPOTS; i++)
        {
          int p = buf.indexOf(String(REMOTE_NAMES[i]) + ":");
          if (p >= 0 && p + 3 < (int)buf.length())
          {
            char st = buf[p + 3];
            if (st == 'F' || st == 'O' || st == 'R') { linkState[i] = st; any = true; }
          }
        }
        if (any)
        {
          if (!lastLinkRx || millis() - lastLinkRx >= LINK_TIMEOUT_MS) Serial.println("Зв'язок із WROOM є");
          lastLinkRx = millis();
        }
      }
      buf = "";
    }
    else if (buf.length() < 80) buf += c;
  }
}
#endif

// =================== СЕРВЕР (окреме завдання на ядрі 0) ===================
// Відповідь: {"status":"ok","reserved":["P3"]} — шукаємо назви своїх місць після "reserved"
#if BOARD_S3
// {"status":"ok","updated":{"P1":true,...,"P6":false},"reserved":[...]}
void applyRemoteFromServer(const String &resp)
{
  int a = resp.indexOf("\"updated\"");
  if (a < 0) return;                          // старий сервер без "updated"
  int b = resp.indexOf('}', a);
  if (b < 0) return;
  String part = resp.substring(a, b);
  for (int i = 0; i < NUM_SPOTS; i++)
  {
    String key = String("\"") + REMOTE_NAMES[i] + "\":";
    int p = part.indexOf(key);
    if (p < 0) continue;
    webState[i] = part.substring(p + key.length()).startsWith("true") ? 'O' : 'F';
  }
  lastWebRx = millis();
}
#endif

void applyReserved(const String &resp)
{
  int idx = resp.indexOf("\"reserved\"");
  if (idx < 0) return;                      // старий сервер без броней — нічого не змінюємо
  // беремо ЛИШЕ масив [...] після "reserved" — інакше назви місць з інших полів
  // відповіді (наприклад "updated") помилково вважались би заброньованими
  int a = resp.indexOf('[', idx);
  int b = a >= 0 ? resp.indexOf(']', a) : -1;
  if (a < 0 || b < 0) return;
  String part = resp.substring(a, b + 1);
  for (int i = 0; i < NUM_SPOTS; i++)
  {
    bool r = part.indexOf(String("\"") + SPOT_NAMES[i] + "\"") >= 0;
    if (r != reservedFlag[i])
    {
      reservedFlag[i] = r;
      Serial.printf("%s: %s\n", SPOT_NAMES[i], r ? "ЗАБРОНЬОВАНО через сайт" : "бронь знята");
    }
  }
}

void postState(const bool snap[])
{
  String body = "{\"spots\":{";
  for (int i = 0; i < NUM_SPOTS; i++)
  {
    if (i) body += ",";
    body += "\"" + String(SPOT_NAMES[i]) + "\":" + (snap[i] ? "true" : "false");
  }
  body += "}}";

  static WiFiClient plain;
  static WiFiClientSecure secure;
  HTTPClient http;
  String url = SERVER_URL;
  if (url.startsWith("https"))
  {
    secure.setInsecure();               // навчальний проєкт: сертифікат не перевіряємо
    http.begin(secure, url);
  }
  else
    http.begin(plain, url);
  http.setConnectTimeout(5000);         // TLS-рукостискання з хмарою триває 1–2 с
  http.setTimeout(5000);
  http.addHeader("Content-Type", "application/json");
  int code = http.POST(body);
  String resp = code > 0 ? http.getString() : String();
  http.end();

  if (code == 200)
  {
    applyReserved(resp);
#if BOARD_S3
    applyRemoteFromServer(resp);
#endif
  }
  else if (code > 0) Serial.printf("Відповідь сервера: %s\n", resp.c_str());
  if (code != lastHttpCode || code != 200)
    Serial.printf("POST %s -> %d\n", body.c_str(), code);
  lastHttpCode = code;
}

// GET /api/parking/barrier?gate=exit → {"open":true} / {"open":false}
// Повертає наступну паузу перед опитуванням.
unsigned long pollBarrier()
{
  static WiFiClient plain;
  static WiFiClientSecure secure;
  HTTPClient http;
  String url = String(BARRIER_URL) + "?gate=" + GATE;
  if (url.startsWith("https")) { secure.setInsecure(); http.begin(secure, url); }
  else http.begin(plain, url);
  http.setConnectTimeout(5000);
  http.setTimeout(5000);
  int code = http.GET();
  String resp = code == 200 ? http.getString() : String();
  http.end();

  static int lastLogged = 0;
  if (code == 200)
  {
    if (resp.indexOf("\"open\":true") >= 0)
    {
      Serial.printf("Сервер: відкрити шлагбаум (%s)\n", GATE);
      openRequest = true;
    }
    lastLogged = 200;
    return BARRIER_POLL_MS;
  }
  if (code != lastLogged)
  {
    lastLogged = code;
    if (code == 404) Serial.println("Шлагбаум: на сервері ще немає /api/parking/barrier — опитую раз на 30 с");
    else Serial.printf("Шлагбаум: помилка опитування %d\n", code);
  }
  return code == 404 ? BARRIER_IDLE_POLL_MS : BARRIER_POLL_MS;
}

void netTask(void *)
{
  unsigned long lastSend = 0;
  unsigned long lastBarrierPoll = 0, barrierPause = 0;
  for (;;)
  {
    bool doSend = false;
    bool snap[NUM_SPOTS];
    if (WiFi.status() == WL_CONNECTED)
    {
      portENTER_CRITICAL(&stateMux);
      if (needSend || lastSend == 0 || millis() - lastSend >= SEND_PERIOD_MS)
      {
        doSend = true;
        needSend = false;
        for (int i = 0; i < NUM_SPOTS; i++) snap[i] = occupied[i];
      }
      portEXIT_CRITICAL(&stateMux);
    }
    if (doSend)
    {
      lastSend = millis();
      postState(snap);
    }
    if (WiFi.status() == WL_CONNECTED && millis() - lastBarrierPoll >= barrierPause)
    {
      lastBarrierPoll = millis();
      barrierPause = pollBarrier();
    }
    vTaskDelay(50 / portTICK_PERIOD_MS);
  }
}

// =================== SETUP / LOOP ===================
void setup()
{
  Serial.begin(115200);
  delay(1000);
  Serial.printf("\nSMART PARKING — %s (%s, %s, %s)\n", BOARD_NAME, SPOT_NAMES[0], SPOT_NAMES[1], SPOT_NAMES[2]);

  for (int i = 0; i < NUM_SPOTS; i++)
  {
    pinMode(TRIG[i], OUTPUT);
    digitalWrite(TRIG[i], LOW);
    pinMode(ECHO[i], INPUT);
    for (int k = 0; k < 3; k++) history[i][k] = 999;
    distances[i] = 999;
#if !USE_595
    pinMode(LED_GREEN[i], OUTPUT);
    pinMode(LED_RED[i], OUTPUT);
#endif
  }
#if USE_595
  pinMode(SR_DATA, OUTPUT);
  pinMode(SR_CLOCK, OUTPUT);
  pinMode(SR_LATCH, OUTPUT);
#endif
  updateLeds();

#if BOARD_S3
  SPI.begin(TFT_SCK, -1, TFT_MOSI, TFT_CS);
  tft.begin(20000000);
  tft.setRotation(1);
  drawStatic();
#endif

  Serial1.begin(115200, SERIAL_8N1, LINK_RX, LINK_TX);   // зв'язок між платами

  barrier.setPeriodHertz(50);
  moveServo(SERVO_CLOSED);              // шлагбаум завжди закритий після ввімкнення

  if (!USE_WIFI)
  {
    Serial.println("Wi-Fi ВИМКНЕНО (USE_WIFI = false) — лише датчики");
    drawNet();
    return;
  }

  delay(500);                         // живлення встоялось — тепер Wi-Fi
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  WiFi.setTxPower(WIFI_POWER_8_5dBm); // менші піки струму (захист від brownout)
  drawNet();

  // мережа — на ядрі 0, датчики/LED/TFT — у loop() на ядрі 1
  xTaskCreatePinnedToCore(netTask, "net", 12288, nullptr, 1, nullptr, 0);
}

void loop()
{
  if (Serial.available())
  {
    char c = Serial.read();
    if (c == 'o') { moveServo(90); Serial.println("Серво 90°"); }
    if (c == 'c') { moveServo(0);  Serial.println("Серво 0°"); }
    if (c == 'b') openRequest = true;     // імітація команди з сервера
  }

  // серво доїхало — знімаємо сигнал
  if (servoDetachAt && (long)(millis() - servoDetachAt) >= 0)
  {
    servoDetachAt = 0;
    barrier.detach();
  }

  // Шлагбаум: відкрити за командою, закрити через OPEN_TIME_MS
  if (openRequest)
  {
    openRequest = false;
    moveServo(SERVO_OPEN);
    barrierOpen = true;
    barrierOpenedAt = millis();           // повторна команда продовжує час відкриття
    Serial.printf("Шлагбаум %s ВІДКРИТО на %lu с\n", GATE, OPEN_TIME_MS / 1000);
  }
  if (barrierOpen && millis() - barrierOpenedAt >= OPEN_TIME_MS)
  {
    barrierOpen = false;
    moveServo(SERVO_CLOSED);
    Serial.printf("Шлагбаум %s закрито\n", GATE);
  }

  if (millis() - lastPing >= PING_GAP_MS)
  {
    lastPing = millis();
    pollNextSensor();
    drawSpots();
  }

  // зв'язок між платами
#if BOARD_S3
  linkReceive();
#else
  if (millis() - lastLinkTx >= 500)
  {
    lastLinkTx = millis();
    linkSend();
  }
#endif

  // блимання для заброньованих місць
  if (millis() - lastBlink >= 400)
  {
    lastBlink = millis();
    blinkOn = !blinkOn;
    updateLeds();
  }

  if (millis() - lastDebug >= 1000)
  {
    lastDebug = millis();
    Serial.print("[cm]");
    for (int i = 0; i < NUM_SPOTS; i++)
      Serial.printf("  %s: %s%s", SPOT_NAMES[i],
                    sensorStuck[i] ? "STUCK" : distances[i] >= 999 ? "---" : String(distances[i]).c_str(),
                    reservedFlag[i] ? " (бронь)" : "");
    Serial.println();
  }

  if (USE_WIFI)
  {
    bool connected = WiFi.status() == WL_CONNECTED;
    if (connected != wifiShown)
    {
      wifiShown = connected;
      if (connected) Serial.printf("Wi-Fi підключено, IP: %s\n", WiFi.localIP().toString().c_str());
      else Serial.println("Wi-Fi втрачено, перепідключення...");
      needSend = true;
      drawNet();
    }
  }
  if (lastHttpCode != shownHttpCode)
  {
    shownHttpCode = lastHttpCode;
    drawNet();
  }
}

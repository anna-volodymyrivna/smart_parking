# Прошивка плат Smart Parking

Один скетч для обох плат — піни й роль вибираються автоматично за типом плати:

| Плата | Місця | Що ще на ній | Шлагбаум |
|---|---|---|---|
| ESP32-S3 («ESP32S3 Dev Module») | P1, P2, P3 | TFT ILI9341, 74HC595 | виїзд |
| ESP32-WROOM («ESP32 Dev Module») | P4, P5, P6 | 74HC595 (або LED напряму) | в'їзд |

## Як прошити

1. Скопіюйте `secrets.example.h` → `secrets.h` (у цій самій папці) і впишіть назву та пароль Wi-Fi.
   `secrets.h` ігнорується git-ом, тож пароль не потрапить у репозиторій.
2. Бібліотеки (Library Manager): **ESP32Servo**, для S3 ще **Adafruit ILI9341** і **Adafruit GFX Library**.
3. Відкрийте `smart_parking_board.ino` в Arduino IDE, виберіть плату й порт, завантажте.
4. Serial Monitor 115200: `o` / `c` — серво 90° / 0°, `b` — імітація команди «відкрити шлагбаум».

## Зв'язок

- Сервер: `https://smartparking-cyan.vercel.app` — `POST /api/parking/update`, `GET /api/parking/barrier?gate=…`
- Між платами UART (навхрест + спільний GND): S3 GPIO17 → WROOM GPIO16, WROOM GPIO17 → S3 GPIO18.
- Серво живити від окремих 5 В зі спільним GND (інакше плата може зависати під час руху шлагбаума).

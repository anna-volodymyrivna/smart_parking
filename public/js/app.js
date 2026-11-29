// Карта парковки: стан місць + бронювання

const POLL_MS = 5000; // раз на 5 с (кожен запит рахується в безкоштовних лімітах Vercel/Upstash)
const MY_KEY = "myReservations"; // { P3: { code, until, name } } — мої броні в цьому браузері

const STATE_CLASSES = [
  "bg-availableSpace/30", "border-availableSpace",
  "bg-occupiedSpace/30", "border-occupiedSpace",
  "bg-reservedSpace/30", "border-reservedSpace",
  "bg-secondaryNav/25", "border-primaryNav",
  "ring-4", "ring-primaryNav", "ring-inset",
];

let lastData = null;
let currentSpot = null;

// ---------- мої броні (localStorage) ----------
function loadMine() {
  try { return JSON.parse(localStorage.getItem(MY_KEY)) || {}; } catch { return {}; }
}
function saveMine(m) {
  try { localStorage.setItem(MY_KEY, JSON.stringify(m)); } catch { /* приватний режим тощо */ }
}

function timeHHMM(ms) {
  return new Date(ms).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" });
}

// ---------- відмальовування ----------
function renderSpot(spotId, isOccupied, reservation, mine) {
  const el = document.getElementById(`spot-${spotId}`);
  if (!el) return;

  el.classList.remove(...STATE_CLASSES);
  el.classList.add("cursor-pointer", "select-none");

  if (isOccupied) {
    el.classList.add("bg-occupiedSpace/30", "border-occupiedSpace");
  } else if (reservation) {
    el.classList.add("bg-reservedSpace/30", "border-reservedSpace");
    if (mine) el.classList.add("ring-4", "ring-primaryNav", "ring-inset");
  } else {
    el.classList.add("bg-availableSpace/30", "border-availableSpace");
  }

  // вміст: назва місця + підпис (через textContent — ім'я з сервера не вставляється як HTML)
  el.textContent = "";
  const title = document.createElement("div");
  title.textContent = spotId;
  const sub = document.createElement("div");
  sub.className = "text-xs font-medium mt-1 leading-snug";
  if (isOccupied) sub.textContent = "Зайнято";
  else if (reservation) {
    sub.textContent = mine
      ? `Ваша бронь до ${timeHHMM(reservation.until)}`
      : `Бронь: ${reservation.name}\nдо ${timeHHMM(reservation.until)}`;
    sub.style.whiteSpace = "pre-line";
  } else sub.textContent = "Вільно";
  el.append(title, sub);
}

async function fetchParkingStatus() {
  try {
    const response = await fetch("/api/parking/status");
    if (!response.ok) return;
    const data = await response.json();
    lastData = data;

    document.getElementById("freeCount").textContent = data.freeCount;
    document.getElementById("occupiedCount").textContent = data.occupiedCount;
    const rc = document.getElementById("reservedCount");
    if (rc) rc.textContent = data.reservedCount ?? 0;

    const statusDot = document.getElementById("statusDot");
    const statusText = document.getElementById("statusText");
    if (data.isOnline) {
      statusDot.classList.replace("bg-occupiedSpace", "bg-availableSpace");
      statusText.textContent = "Онлайн";
    } else {
      statusDot.classList.replace("bg-availableSpace", "bg-occupiedSpace");
      statusText.textContent = "Офлайн";
    }

    // прибрати з «моїх» броні, яких на сервері вже немає (минули, скасовані, авто заїхало)
    const mine = loadMine();
    const reservations = data.reservations || {};
    for (const spot of Object.keys(mine)) {
      if (!reservations[spot] || reservations[spot].until !== mine[spot].until) delete mine[spot];
    }
    saveMine(mine);

    for (const [spotId, isOccupied] of Object.entries(data.spots)) {
      renderSpot(spotId, isOccupied, reservations[spotId], !!mine[spotId]);
    }
  } catch (error) {
    console.error("Помилка отримання даних парковки:", error);
  }
}

// ---------- вікно бронювання ----------
const $ = (id) => document.getElementById(id);

function showError(msg) {
  $("resError").textContent = msg;
  $("resError").classList.toggle("hidden", !msg);
}

function openModal(spot) {
  if (!lastData) return;
  currentSpot = spot;
  const occupied = lastData.spots[spot];
  const reservation = (lastData.reservations || {})[spot];
  const mine = loadMine()[spot];

  showError("");
  $("resForm").classList.add("hidden");
  $("resCancelBox").classList.add("hidden");
  $("resDone").classList.add("hidden");

  if (occupied) {
    $("resTitle").textContent = `Місце ${spot}`;
    showError("Це місце зараз зайняте — оберіть вільне (зелене).");
  } else if (reservation) {
    $("resTitle").textContent = `Бронь ${spot}`;
    $("resCancelInfo").textContent = `Заброньовано на «${reservation.name}» до ${timeHHMM(reservation.until)}.`;
    $("resCode").value = mine ? mine.code : "";
    $("resCodeLabel").classList.toggle("hidden", !!mine);   // свій код уже знаємо
    $("resCancelBox").classList.remove("hidden");
  } else {
    $("resTitle").textContent = `Бронювання ${spot}`;
    $("resForm").classList.remove("hidden");
    $("resName").focus();
  }
  $("resModal").classList.remove("hidden");
}

function closeModal() {
  $("resModal").classList.add("hidden");
  currentSpot = null;
}

async function postJson(url, body) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Помилка ${r.status}`);
  return data;
}

$("resForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("resName").value.trim();
  if (!name) return showError("Вкажіть ім'я або номер авто.");
  showError("");
  try {
    const data = await postJson("/api/parking/reserve", {
      spot: currentSpot,
      name,
      minutes: Number($("resMinutes").value),
    });
    const mine = loadMine();
    mine[data.spot] = { code: data.code, until: data.until, name: data.name };
    saveMine(mine);

    $("resForm").classList.add("hidden");
    $("resDoneText").textContent = `Місце ${data.spot} заброньовано до ${timeHHMM(data.until)}.`;
    $("resDoneCode").textContent = data.code;
    $("resDone").classList.remove("hidden");
    fetchParkingStatus();
  } catch (err) {
    showError(err.message);
    fetchParkingStatus();
  }
});

$("resCancelBtn").addEventListener("click", async () => {
  const code = $("resCode").value.trim();
  if (!/^\d{4}$/.test(code)) {
    $("resCodeLabel").classList.remove("hidden");
    return showError("Введіть 4-значний код броні.");
  }
  try {
    await postJson("/api/parking/cancel", { spot: currentSpot, code });
    const mine = loadMine();
    delete mine[currentSpot];
    saveMine(mine);
    closeModal();
    fetchParkingStatus();
  } catch (err) {
    showError(err.message);
  }
});

$("resClose").addEventListener("click", closeModal);
$("resModal").addEventListener("click", (e) => { if (e.target.id === "resModal") closeModal(); });

for (const spot of ["P1", "P2", "P3", "P4", "P5", "P6"]) {
  const el = document.getElementById(`spot-${spot}`);
  if (el) el.addEventListener("click", () => openModal(spot));
}

fetchParkingStatus();
setInterval(fetchParkingStatus, POLL_MS);

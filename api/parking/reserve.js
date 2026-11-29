// POST /api/parking/reserve — забронювати місце
//   запит:     {"spot":"P3","name":"Олег","minutes":30}
//   відповідь: {"status":"ok","spot":"P3","code":"4821","until":1764432000000}
// code — секретний код, потрібен, щоб скасувати бронь (сайт зберігає його в браузері)

const crypto = require("crypto");
const {
  store, SPOTS, cors,
  RES_MIN_MINUTES, RES_MAX_MINUTES, RES_DEFAULT_MINUTES,
} = require("../../lib/parking");

module.exports = async function handler(req, res) {
  cors(res, "POST");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method Not Allowed. Use POST." });

  try {
    const { spot, name, minutes } = req.body || {};

    if (!SPOTS.includes(spot)) {
      return res.status(400).json({ error: "Невідоме місце. Можливі: P1–P6." });
    }
    const cleanName = typeof name === "string" ? name.trim().slice(0, 30) : "";
    if (!cleanName) {
      return res.status(400).json({ error: "Вкажіть ім'я або номер авто." });
    }
    let mins = Number(minutes ?? RES_DEFAULT_MINUTES);
    if (!Number.isFinite(mins)) mins = RES_DEFAULT_MINUTES;
    mins = Math.round(Math.min(RES_MAX_MINUTES, Math.max(RES_MIN_MINUTES, mins)));

    if (await store.isOccupied(spot)) {
      return res.status(409).json({ error: `Місце ${spot} зараз зайняте.` });
    }

    const now = Date.now();
    const data = {
      name: cleanName,
      code: String(crypto.randomInt(1000, 10000)),
      until: now + mins * 60000,
      createdAt: now,
    };

    const created = await store.createReservation(spot, data, mins * 60);
    if (!created) {
      return res.status(409).json({ error: `Місце ${spot} вже заброньоване.` });
    }

    return res.status(200).json({ status: "ok", spot, code: data.code, until: data.until, name: data.name });
  } catch (error) {
    console.error("reserve error:", error);
    return res.status(500).json({ error: "Помилка бронювання" });
  }
};

// POST /api/parking/update — плата ESP32 надсилає стан своїх місць
//   запит:     {"spots":{"P1":true,"P3":false,"P5":false}}
//   відповідь: {"status":"ok","reserved":["P3"]}   ← які з її місць зараз заброньовані
//
// Якщо авто заїхало на заброньоване місце — бронь вважається виконаною і знімається.

const { store, SPOTS, cors } = require("../../lib/parking");

module.exports = async function handler(req, res) {
  cors(res, "POST");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method Not Allowed. Use POST." });

  try {
    const { spots } = req.body || {};
    if (!spots || typeof spots !== "object") {
      return res.status(400).json({ error: "Невірний формат JSON. Очікується об'єкт spots." });
    }

    const partial = {};
    for (const s of SPOTS) {
      if (typeof spots[s] === "boolean") partial[s] = spots[s];
    }
    const sent = Object.keys(partial);
    if (!sent.length) return res.status(400).json({ error: "Немає жодного місця P1..P6 у spots." });

    await store.setSpots(partial, Date.now());

    const reservations = await store.getReservations(sent);
    const reserved = [];
    for (const s of sent) {
      if (!reservations[s]) continue;
      if (partial[s]) {
        await store.deleteReservation(s);   // авто заїхало — бронь виконана
      } else {
        reserved.push(s);
      }
    }

    return res.status(200).json({ status: "ok", reserved });
  } catch (error) {
    console.error("update error:", error);
    return res.status(500).json({ error: "Помилка збереження даних у базу" });
  }
};

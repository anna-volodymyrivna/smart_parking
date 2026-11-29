// POST /api/parking/cancel — скасувати свою бронь
//   запит: {"spot":"P3","code":"4821"}

const { store, SPOTS, cors } = require("../../lib/parking");

module.exports = async function handler(req, res) {
  cors(res, "POST");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method Not Allowed. Use POST." });

  try {
    const { spot, code } = req.body || {};
    if (!SPOTS.includes(spot)) return res.status(400).json({ error: "Невідоме місце." });

    const r = await store.getReservation(spot);
    if (!r) return res.status(404).json({ error: `На місці ${spot} немає броні (можливо, вона вже минула).` });
    if (String(code) !== String(r.code)) return res.status(403).json({ error: "Невірний код броні." });

    await store.deleteReservation(spot);
    return res.status(200).json({ status: "ok", spot });
  } catch (error) {
    console.error("cancel error:", error);
    return res.status(500).json({ error: "Помилка скасування броні" });
  }
};

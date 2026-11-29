// GET /api/parking/status — стан парковки для сайту
//   {"spots":{"P1":false,...},"reservations":{"P3":{"name":"Олег","until":1764432000000},...},
//    "freeCount":4,"occupiedCount":1,"reservedCount":1,"isOnline":true}

const { cors, buildStatus } = require("../../lib/parking");

module.exports = async function handler(req, res) {
  cors(res, "GET");
  if (req.method === "OPTIONS") return res.status(200).end();

  try {
    return res.status(200).json(await buildStatus());
  } catch (error) {
    console.error("status error:", error);
    return res.status(500).json({ error: "Помилка читання даних із бази" });
  }
};

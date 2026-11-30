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

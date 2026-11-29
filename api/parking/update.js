const { Redis } = require("@upstash/redis");

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN,
});

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed. Use POST." });
  }

  try {
    const { spots } = req.body || {};

    if (!spots || typeof spots !== "object") {
      return res.status(400).json({ error: "Невірний формат JSON. Очікується об'єкт spots." });
    }

    const currentData = (await redis.get("parking_state")) || {
      spots: { P1: false, P2: false, P3: false, P4: false, P5: false, P6: false },
      lastSeen: null,
    };

    for (const spot of ["P1", "P2", "P3", "P4", "P5", "P6"]) {
      if (typeof spots[spot] === "boolean") {
        currentData.spots[spot] = spots[spot];
      }
    }

    currentData.lastSeen = Date.now();

    await redis.set("parking_state", currentData);

    return res.status(200).json({ status: "ok", updated: currentData.spots });
  } catch (error) {
    console.error("Redis update error:", error);
    return res.status(500).json({ error: "Помилка збереження даних у базу" });
  }
};
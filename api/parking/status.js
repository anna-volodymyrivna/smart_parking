const { Redis } = require("@upstash/redis");

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN,
});

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  try {
    const data = (await redis.get("parking_state")) || {
      spots: { P1: false, P2: false, P3: false, P4: false, P5: false, P6: false },
      lastSeen: null,
    };

    const totalSpots = 6;
    const occupiedCount = Object.values(data.spots).filter(Boolean).length;
    const freeCount = totalSpots - occupiedCount;

    const isOnline = data.lastSeen !== null && Date.now() - data.lastSeen < 60000;

    return res.status(200).json({
      spots: data.spots,
      freeCount,
      occupiedCount,
      isOnline,
    });
  } catch (error) {
    console.error("Redis status error:", error);
    return res.status(500).json({ error: "Помилка читання даних із бази" });
  }
};
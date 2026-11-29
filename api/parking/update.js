const { Redis } = require("@upstash/redis");

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN,
});

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method Not Allowed" });

  try {
    const { spots } = req.body || {};
    if (!spots || typeof spots !== "object") {
      return res.status(400).json({ error: "Невірний формат JSON" });
    }

    const now = Date.now();

    const currentData = (await redis.get("parking_state")) || {
      spots: { P1: false, P2: false, P3: false, P4: false, P5: false, P6: false },
      activeSince: {},
      lastSeen: null,
    };

    if (!currentData.activeSince) currentData.activeSince = {};

    const newSessions = [];

    for (const spot of ["P1", "P2", "P3", "P4", "P5", "P6"]) {
      if (typeof spots[spot] !== "boolean") continue;

      const wasOccupied = Boolean(currentData.spots[spot]);
      const isOccupied = spots[spot];

      if (!wasOccupied && isOccupied) {
        currentData.activeSince[spot] = now;
      }

      if (wasOccupied && !isOccupied) {
        const startTime = currentData.activeSince[spot] || now - 60000;
        const durationMs = Math.max(now - startTime, 60000);
        newSessions.push({
          spot,
          startTime,
          endTime: now,
          durationMs,
        });
        delete currentData.activeSince[spot];
      }

      currentData.spots[spot] = isOccupied;
    }

    currentData.lastSeen = now;
    await redis.set("parking_state", currentData);

    if (newSessions.length > 0) {
      const history = (await redis.get("parking_history")) || [];
      const updatedHistory = [...newSessions, ...history].slice(0, 500);
      await redis.set("parking_history", updatedHistory);
    }
    const occupiedCount = Object.values(currentData.spots).filter(Boolean).length;
    const hourKey = new Date(now).toISOString().slice(0, 13);
    const hourlyStats = (await redis.get("parking_hourly")) || {};
    hourlyStats[hourKey] = Math.max(hourlyStats[hourKey] || 0, occupiedCount);
    await redis.set("parking_hourly", hourlyStats);

    return res.status(200).json({ status: "ok", updated: currentData.spots });
  } catch (error) {
    console.error("Redis update error:", error);
    return res.status(500).json({ error: "Помилка збереження даних" });
  }
};
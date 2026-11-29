const { Redis } = require("@upstash/redis");

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN,
});

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");

  if (req.method === "OPTIONS") return res.status(200).end();

  try {
    const period = req.query.period || "day";
    const now = Date.now();

    const periodMsMap = {
      day: 24 * 60 * 60 * 1000,
      week: 7 * 24 * 60 * 60 * 1000,
      month: 30 * 24 * 60 * 60 * 1000,
    };
    const cutoff = now - (periodMsMap[period] || periodMsMap.day);

    const currentData = (await redis.get("parking_state")) || {
      spots: { P1: false, P2: false, P3: false, P4: false, P5: false, P6: false },
      activeSince: {},
      lastSeen: null,
    };
    const history = (await redis.get("parking_history")) || [];
    const hourlyStats = (await redis.get("parking_hourly")) || {};

    const isOnline = currentData.lastSeen !== null && now - currentData.lastSeen < 60000;

    const periodSessions = history.filter((s) => s.endTime >= cutoff);

    const activeSpots = Object.entries(currentData.spots).filter(([, occ]) => occ);
    const totalCars = periodSessions.length + activeSpots.length;

    let totalDurationMs = periodSessions.reduce((acc, s) => acc + s.durationMs, 0);
    for (const [spot] of activeSpots) {
      const start = currentData.activeSince?.[spot] || now;
      totalDurationMs += Math.max(now - start, 60000);
    }
    const avgDurationMin = totalCars > 0 ? Math.round(totalDurationMs / totalCars / 60000) : 0;

    const currentOccupancyPct = Math.round((activeSpots.length / 6) * 100);

    const targetHours = [8, 10, 12, 14, 16, 18, 20];
    const kyivOffsetMs = 2 * 60 * 60 * 1000;
    const todayPrefix = new Date(now + kyivOffsetMs).toISOString().slice(0, 10);

    let peakHour = "—";
    let peakCount = 0;

    const chart = targetHours.map((h) => {
      const utcHour = (h - 2 + 24) % 24;
      const key = `${todayPrefix}T${String(utcHour).padStart(2, "0")}`;
      const count = hourlyStats[key] || 0;

      if (count > peakCount) {
        peakCount = count;
        peakHour = `${String(h).padStart(2, "0")}:00–${String(h + 1).padStart(2, "0")}:00`;
      }

      return {
        label: `${String(h).padStart(2, "0")}:00`,
        count,
      };
    });

    if (peakCount === 0 && activeSpots.length > 0) {
      peakCount = activeSpots.length;
      const curH = new Date(now + kyivOffsetMs).getUTCHours();
      peakHour = `${String(curH).padStart(2, "0")}:00–${String((curH + 1) % 24).padStart(2, "0")}:00`;
    }

    return res.status(200).json({
      isOnline,
      occupancyPct: currentOccupancyPct,
      totalCars,
      avgDurationMin,
      peakHour,
      peakCount,
      chart,
    });
  } catch (error) {
    console.error("Stats error:", error);
    return res.status(500).json({ error: "Помилка отримання статистики" });
  }
};
const { store, SPOTS, cors } = require("../../lib/parking");

module.exports = async function handler(req, res) {
  cors(res, "GET");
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

    const { state, activeSince, history, hourlyStats } = await store.getStatsData();

    const isOnline = state.lastSeen !== null && now - state.lastSeen < 60000;

    const periodSessions = history.filter((s) => s.endTime >= cutoff);

    const activeSpots = SPOTS.filter((s) => state.spots[s]);
    const totalCars = periodSessions.length + activeSpots.length;

    let totalDurationMs = periodSessions.reduce((acc, s) => acc + s.durationMs, 0);
    for (const spot of activeSpots) {
      const start = activeSince[spot] || now;
      totalDurationMs += Math.max(now - start, 60000);
    }
    const avgDurationMin = totalCars > 0 ? Math.round(totalDurationMs / totalCars / 60000) : 0;

    const occupancyPct = Math.round((activeSpots.length / SPOTS.length) * 100);

    const targetHours = [8, 10, 12, 14, 16, 18, 20];
    const kyivOffsetMs = 2 * 60 * 60 * 1000;

    let peakHour = "—";
    let peakCount = 0;

    for (const [isoHourKey, count] of Object.entries(hourlyStats)) {
      const hourTimestamp = Date.parse(`${isoHourKey}:00:00Z`);
      if (Number.isNaN(hourTimestamp) || hourTimestamp < cutoff) continue;

      if (count > peakCount) {
        peakCount = count;
        const kyivHour = new Date(hourTimestamp + kyivOffsetMs).getUTCHours();
        peakHour = `${String(kyivHour).padStart(2, "0")}:00–${String((kyivHour + 1) % 24).padStart(2, "0")}:00`;
      }
    }

    const chart = targetHours.map((h) => {
      let maxInSlot = 0;

      for (const [isoHourKey, count] of Object.entries(hourlyStats)) {
        const hourTimestamp = Date.parse(`${isoHourKey}:00:00Z`);
        if (Number.isNaN(hourTimestamp) || hourTimestamp < cutoff) continue;

        const kyivHour = new Date(hourTimestamp + kyivOffsetMs).getUTCHours();
        if (kyivHour === h || kyivHour === (h + 1) % 24) {
          maxInSlot = Math.max(maxInSlot, count);
        }
      }

      return {
        label: `${String(h).padStart(2, "0")}:00`,
        count: maxInSlot,
      };
    });

    if (peakCount === 0 && activeSpots.length > 0) {
      peakCount = activeSpots.length;
      const curH = new Date(now + kyivOffsetMs).getUTCHours();
      peakHour = `${String(curH).padStart(2, "0")}:00–${String((curH + 1) % 24).padStart(2, "0")}:00`;

      const slotIndex = targetHours.findIndex((h) => curH === h || curH === (h + 1) % 24);
      if (slotIndex !== -1) chart[slotIndex].count = activeSpots.length;
    }

    return res.status(200).json({
      isOnline,
      occupancyPct,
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
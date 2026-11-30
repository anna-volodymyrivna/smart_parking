const SPOTS = ["P1", "P2", "P3", "P4", "P5", "P6"];

const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

const SPOTS_KEY = "parking:spots";
const ACTIVE_SINCE_KEY = "parking:active_since";
const HISTORY_KEY = "parking:history";
const HOURLY_KEY = "parking:hourly";
const resKey = (spot) => `parking:res:${spot}`;
const barrierKey = (gate) => `parking:barrier:${gate}`;

function toBool(v) {
  return v === true || v === 1 || v === "1" || v === "true";
}
function toObj(v) {
  if (!v) return null;
  if (typeof v === "string") {
    try { return JSON.parse(v); } catch { return null; }
  }
  return v;
}

function redisStore() {
  const { Redis } = require("@upstash/redis");
  const redis = new Redis({ url: redisUrl, token: redisToken });

  return {
    kind: "redis",

    async setSpots(partial, now) {
      const [prevHash, activeSinceRaw] = await Promise.all([
        redis.hgetall(SPOTS_KEY),
        redis.get(ACTIVE_SINCE_KEY),
      ]);
      const prevHashSafe = prevHash || {};
      const activeSince = toObj(activeSinceRaw) || {};

      const prevSpots = {};
      for (const s of SPOTS) prevSpots[s] = toBool(prevHashSafe[s]);

      const newSessions = [];
      const updatedSpots = { ...prevSpots };

      for (const [spot, isOccupied] of Object.entries(partial)) {
        const wasOccupied = prevSpots[spot];

        if (!wasOccupied && isOccupied) {
          activeSince[spot] = now;
        } else if (wasOccupied && !isOccupied) {
          const startTime = activeSince[spot] || now - 60000;
          const durationMs = Math.max(now - startTime, 60000);
          newSessions.push({ spot, startTime, endTime: now, durationMs });
          delete activeSince[spot];
        } else if (isOccupied && !activeSince[spot]) {
          activeSince[spot] = now;
        }

        updatedSpots[spot] = isOccupied;
      }

      const fields = { lastSeen: now };
      for (const [spot, occupied] of Object.entries(partial)) {
        fields[spot] = occupied ? 1 : 0;
      }
      await Promise.all([
        redis.hset(SPOTS_KEY, fields),
        redis.set(ACTIVE_SINCE_KEY, activeSince),
      ]);

      if (newSessions.length > 0) {
        const history = toObj(await redis.get(HISTORY_KEY)) || [];
        const updatedHistory = [...newSessions, ...history].slice(0, 500);
        await redis.set(HISTORY_KEY, updatedHistory);
      }

      const occupiedCount = Object.values(updatedSpots).filter(Boolean).length;
      const hourKey = new Date(now).toISOString().slice(0, 13);
      const hourlyStats = toObj(await redis.get(HOURLY_KEY)) || {};
      hourlyStats[hourKey] = Math.max(hourlyStats[hourKey] || 0, occupiedCount);
      await redis.set(HOURLY_KEY, hourlyStats);
    },

    async getState() {
      const h = (await redis.hgetall(SPOTS_KEY)) || {};
      const spots = {};
      for (const s of SPOTS) spots[s] = toBool(h[s]);
      return { spots, lastSeen: h.lastSeen ? Number(h.lastSeen) : null };
    },

    async getStatsData() {
      const [state, activeSinceRaw, historyRaw, hourlyRaw] = await Promise.all([
        this.getState(),
        redis.get(ACTIVE_SINCE_KEY),
        redis.get(HISTORY_KEY),
        redis.get(HOURLY_KEY),
      ]);
      return {
        state,
        activeSince: toObj(activeSinceRaw) || {},
        history: toObj(historyRaw) || [],
        hourlyStats: toObj(hourlyRaw) || {},
      };
    },

    async isOccupied(spot) {
      return toBool(await redis.hget(SPOTS_KEY, spot));
    },

    async getReservations(spots = SPOTS) {
      const values = await redis.mget(...spots.map(resKey));
      const out = {};
      spots.forEach((s, i) => (out[s] = toObj(values[i])));
      return out;
    },

    async getReservation(spot) {
      return toObj(await redis.get(resKey(spot)));
    },

    async createReservation(spot, data, ttlSec) {
      const r = await redis.set(resKey(spot), data, { nx: true, ex: ttlSec });
      return r === "OK";
    },

    async deleteReservation(spot) {
      await redis.del(resKey(spot));
    },

    // Шлагбаум: команда «відкрити» з терміном дії; плата забирає її один раз (GETDEL)
    async requestBarrier(gate, data, ttlSec) {
      await redis.set(barrierKey(gate), data, { ex: ttlSec });
    },
    async takeBarrier(gate) {
      return toObj(await redis.getdel(barrierKey(gate)));
    },
  };
}

function memoryStore() {
  const spots = Object.fromEntries(SPOTS.map((s) => [s, false]));
  let lastSeen = null;
  const activeSince = {};
  let history = [];
  const hourlyStats = {};
  const reservations = new Map();
  const barriers = new Map();

  const alive = (spot) => {
    const r = reservations.get(spot);
    if (r && r.until <= Date.now()) reservations.delete(spot);
    return reservations.get(spot) || null;
  };

  return {
    kind: "memory",
    async setSpots(partial, now) {
      for (const [s, v] of Object.entries(partial)) {
        const isOccupied = !!v;
        if (!spots[s] && isOccupied) {
          activeSince[s] = now;
        } else if (spots[s] && !isOccupied) {
          const startTime = activeSince[s] || now - 60000;
          history = [
            { spot: s, startTime, endTime: now, durationMs: Math.max(now - startTime, 60000) },
            ...history,
          ].slice(0, 500);
          delete activeSince[s];
        }
        spots[s] = isOccupied;
      }
      lastSeen = now;
      const occupiedCount = Object.values(spots).filter(Boolean).length;
      const hourKey = new Date(now).toISOString().slice(0, 13);
      hourlyStats[hourKey] = Math.max(hourlyStats[hourKey] || 0, occupiedCount);
    },
    async getState() {
      return { spots: { ...spots }, lastSeen };
    },
    async getStatsData() {
      return {
        state: { spots: { ...spots }, lastSeen },
        activeSince: { ...activeSince },
        history: [...history],
        hourlyStats: { ...hourlyStats },
      };
    },
    async isOccupied(spot) {
      return !!spots[spot];
    },
    async getReservations(list = SPOTS) {
      return Object.fromEntries(list.map((s) => [s, alive(s)]));
    },
    async getReservation(spot) {
      return alive(spot);
    },
    async createReservation(spot, data) {
      if (alive(spot)) return false;
      reservations.set(spot, data);
      return true;
    },
    async deleteReservation(spot) {
      reservations.delete(spot);
    },
    async requestBarrier(gate, data, ttlSec) {
      barriers.set(gate, { data, until: Date.now() + ttlSec * 1000 });
    },
    async takeBarrier(gate) {
      const b = barriers.get(gate);
      barriers.delete(gate);
      return b && b.until > Date.now() ? b.data : null;
    },
  };
}

const store = redisUrl && redisToken ? redisStore() : memoryStore();

module.exports = { store, SPOTS };
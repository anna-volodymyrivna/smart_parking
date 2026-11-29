// Сховище стану парковки.
// На Vercel (є змінні Upstash) — Redis; локально (npm start без змінних) — пам'ять процесу.
//
// Структура в Redis:
//   parking:spots       — hash: P1..P6 = "1"/"0" (зайнято), lastSeen = мітка часу (мс)
//   parking:res:<spot>  — JSON броні {name, code, until, createdAt}, з TTL = час броні
//                         (Redis сам видаляє прострочені броні)

const SPOTS = ["P1", "P2", "P3", "P4", "P5", "P6"];

const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

const SPOTS_KEY = "parking:spots";
const resKey = (spot) => `parking:res:${spot}`;

// Upstash автоматично перетворює JSON-рядки на об'єкти, а "1" на 1 — приводимо до одного вигляду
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

    // 1 команда: записати стан місць, які надіслала плата, + час останнього зв'язку
    async setSpots(partial, now) {
      const fields = { lastSeen: now };
      for (const [spot, occupied] of Object.entries(partial)) fields[spot] = occupied ? 1 : 0;
      await redis.hset(SPOTS_KEY, fields);
    },

    // 1 команда
    async getState() {
      const h = (await redis.hgetall(SPOTS_KEY)) || {};
      const spots = {};
      for (const s of SPOTS) spots[s] = toBool(h[s]);
      return { spots, lastSeen: h.lastSeen ? Number(h.lastSeen) : null };
    },

    // 1 команда
    async isOccupied(spot) {
      return toBool(await redis.hget(SPOTS_KEY, spot));
    },

    // 1 команда (MGET)
    async getReservations(spots = SPOTS) {
      const values = await redis.mget(...spots.map(resKey));
      const out = {};
      spots.forEach((s, i) => (out[s] = toObj(values[i])));
      return out;
    },

    async getReservation(spot) {
      return toObj(await redis.get(resKey(spot)));
    },

    // Атомарно: створює бронь, лише якщо її ще немає (NX). Повертає true/false.
    async createReservation(spot, data, ttlSec) {
      const r = await redis.set(resKey(spot), data, { nx: true, ex: ttlSec });
      return r === "OK";
    },

    async deleteReservation(spot) {
      await redis.del(resKey(spot));
    },
  };
}

function memoryStore() {
  const spots = Object.fromEntries(SPOTS.map((s) => [s, false]));
  let lastSeen = null;
  const reservations = new Map(); // spot -> data

  const alive = (spot) => {
    const r = reservations.get(spot);
    if (r && r.until <= Date.now()) reservations.delete(spot);
    return reservations.get(spot) || null;
  };

  return {
    kind: "memory",
    async setSpots(partial, now) {
      for (const [s, v] of Object.entries(partial)) spots[s] = !!v;
      lastSeen = now;
    },
    async getState() {
      return { spots: { ...spots }, lastSeen };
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
  };
}

const store = redisUrl && redisToken ? redisStore() : memoryStore();

module.exports = { store, SPOTS };

// Спільна логіка для API (Vercel-функції та локальний server.js)

const { store, SPOTS } = require("./store");

const ONLINE_MS = 60000;           // плата вважається онлайн, якщо писала протягом 60 с
const RES_MIN_MINUTES = 5;
const RES_MAX_MINUTES = 120;
const RES_DEFAULT_MINUTES = 30;

function cors(res, methods) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", `${methods}, OPTIONS`);
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

// Публічний вигляд броні: без коду скасування
function publicReservation(r) {
  return r ? { name: r.name, until: r.until } : null;
}

async function buildStatus() {
  const [state, reservations] = await Promise.all([store.getState(), store.getReservations()]);

  const publicRes = {};
  let occupiedCount = 0;
  let reservedCount = 0;
  for (const s of SPOTS) {
    publicRes[s] = publicReservation(reservations[s]);
    if (state.spots[s]) occupiedCount++;
    else if (reservations[s]) reservedCount++;
  }

  return {
    spots: state.spots,
    reservations: publicRes,
    freeCount: SPOTS.length - occupiedCount - reservedCount,
    occupiedCount,
    reservedCount,
    isOnline: state.lastSeen !== null && Date.now() - state.lastSeen < ONLINE_MS,
  };
}

module.exports = {
  store,
  SPOTS,
  cors,
  buildStatus,
  publicReservation,
  RES_MIN_MINUTES,
  RES_MAX_MINUTES,
  RES_DEFAULT_MINUTES,
};

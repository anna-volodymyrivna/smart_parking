const express = require("express");
const cors = require("cors");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "../public")));

let parkingState = {
  spots: {
    P1: false,
    P2: false,
    P3: false,
    P4: false,
    P5: false,
    P6: false,
  },
  lastSeen: null,
};

app.post("/api/parking/update", (req, res) => {
  const { spots } = req.body;

  if (!spots || typeof spots !== "object") {
    return res.status(400).json({ error: "Невірний формат даних. Очікується об'єкт spots." });
  }

  for (const spot of ["P1", "P2", "P3", "P4", "P5", "P6"]) {
    if (typeof spots[spot] === "boolean") {
      parkingState.spots[spot] = spots[spot];
    }
  }

  parkingState.lastSeen = Date.now();
  console.log("Отримано дані від ESP32:", parkingState.spots);

  res.json({ status: "ok", updated: parkingState.spots });
});

app.get("/api/parking/status", (req, res) => {
  const totalSpots = 6;
  const occupiedCount = Object.values(parkingState.spots).filter(Boolean).length;
  const freeCount = totalSpots - occupiedCount;

  const isOnline = parkingState.lastSeen !== null && (Date.now() - parkingState.lastSeen) < 60000;

  res.json({
    spots: parkingState.spots,
    freeCount,
    occupiedCount,
    isOnline,
  });
});

app.listen(PORT, () => {
  console.log(`Сервер запущено на http://localhost:${PORT}`);
});
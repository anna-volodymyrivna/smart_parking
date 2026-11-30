const express = require("express");
const cors = require("cors");
const path = require("path");
const { store } = require("../lib/parking");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "../public")));

app.all("/api/parking/update", require("../api/parking/update"));
app.all("/api/parking/status", require("../api/parking/status"));
app.all("/api/parking/reserve", require("../api/parking/reserve"));
app.all("/api/parking/cancel", require("../api/parking/cancel"));
app.all("/api/parking/stats", require("../api/parking/stats"));
app.all("/api/parking/barrier", require("../api/parking/barrier"));

app.listen(PORT, () => {
  console.log(`Сервер запущено на http://localhost:${PORT} (сховище: ${store.kind})`);
});

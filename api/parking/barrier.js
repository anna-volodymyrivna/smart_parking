// Шлагбауми: в'їзд (ESP32-WROOM) і виїзд (ESP32-S3)
//
// POST /api/parking/barrier   — сайт просить відкрити шлагбаум
//   в'їзд:  {"gate":"entry"}
//   виїзд:  {"gate":"exit","payment":{"method":"card","last4":"4242"}}   ← лише після оплати
//           method: "card" | "wallet" (Apple Pay / Google Pay). Оплата — імітація, номер картки
//           на сервер не надсилається.
//   відповідь: {"status":"ok","gate":"exit"}
//
// GET /api/parking/barrier?gate=exit   — плата питає, чи треба відкрити
//   відповідь: {"open":true} — один раз (команда одразу видаляється), далі {"open":false}
//   Якщо плата не забрала команду за 60 с — команда зникає сама.

const { store, cors } = require("../../lib/parking");

const GATES = ["entry", "exit"];
const PAYMENT_METHODS = ["card", "wallet"];
const COMMAND_TTL_SEC = 60;

module.exports = async function handler(req, res) {
  cors(res, "GET, POST");
  if (req.method === "OPTIONS") return res.status(200).end();

  try {
    if (req.method === "GET") {
      const gate = req.query && req.query.gate;
      if (!GATES.includes(gate)) return res.status(400).json({ error: "gate має бути entry або exit" });
      const cmd = await store.takeBarrier(gate);
      return res.status(200).json({ open: !!cmd });
    }

    if (req.method === "POST") {
      const { gate, payment } = req.body || {};
      if (!GATES.includes(gate)) return res.status(400).json({ error: "Невідомий шлагбаум." });

      const data = { at: Date.now() };
      if (gate === "exit") {
        if (!payment || !PAYMENT_METHODS.includes(payment.method)) {
          return res.status(402).json({ error: "Щоб відкрити виїзд, спершу оплатіть паркування." });
        }
        data.payment = { method: payment.method };
        if (payment.method === "card" && /^\d{4}$/.test(String(payment.last4 || ""))) {
          data.payment.last4 = String(payment.last4);
        }
      }

      await store.requestBarrier(gate, data, COMMAND_TTL_SEC);
      return res.status(200).json({ status: "ok", gate });
    }

    return res.status(405).json({ error: "Method Not Allowed. Use GET or POST." });
  } catch (error) {
    console.error("barrier error:", error);
    return res.status(500).json({ error: "Помилка керування шлагбаумом" });
  }
};

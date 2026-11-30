// Шлагбауми: «Відкрити в'їзд» — одразу; «Відкрити виїзд» — після (демо) оплати

const PARKING_FEE_UAH = 50; // сума для демо-оплати

const el = (id) => document.getElementById(id);
let payMethod = null;

async function openBarrier(gate, payment) {
  const r = await fetch("/api/parking/barrier", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payment ? { gate, payment } : { gate }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Помилка ${r.status}`);
  return data;
}

// тимчасовий напис на кнопці
function flashButton(btn, text, ms) {
  const original = btn.dataset.label || btn.textContent;
  btn.dataset.label = original;
  btn.textContent = text;
  btn.disabled = true;
  setTimeout(() => {
    btn.textContent = original;
    btn.disabled = false;
  }, ms);
}

// ---------- в'їзд ----------
el("openEntryBtn").addEventListener("click", async () => {
  const btn = el("openEntryBtn");
  btn.disabled = true;
  try {
    await openBarrier("entry");
    flashButton(btn, "Відкривається…", 4000);
  } catch (err) {
    console.error(err);
    flashButton(btn, "Помилка, ще раз", 2500);
  }
});

// ---------- виїзд: вікно оплати ----------
function showPayPart(part) {
  for (const id of ["payStep", "payProcessing", "payDone"]) {
    el(id).classList.toggle("hidden", id !== part);
  }
}

function payError(msg) {
  el("payError").textContent = msg || "";
  el("payError").classList.toggle("hidden", !msg);
}

function selectMethod(method) {
  payMethod = method;
  document.querySelectorAll(".pay-method").forEach((b) => {
    const on = b.dataset.method === method;
    b.classList.toggle("ring-2", on);
    b.classList.toggle("ring-primaryNav", on);
    b.classList.toggle("bg-primaryNav/10", on);
    b.setAttribute("aria-checked", on ? "true" : "false");
  });
  el("cardFields").classList.toggle("hidden", method !== "card");
  el("payBtn").disabled = false;
  el("payBtn").textContent = method === "wallet"
    ? `Оплатити ${PARKING_FEE_UAH} грн через Apple Pay / Google Pay`
    : `Оплатити ${PARKING_FEE_UAH} грн`;
  payError("");
  if (method === "card") el("cardNumber").focus();
}

function openPayModal() {
  payMethod = null;
  el("payAmount").textContent = `${PARKING_FEE_UAH} грн`;
  el("cardNumber").value = "";
  el("cardExp").value = "";
  el("cardCvv").value = "";
  document.querySelectorAll(".pay-method").forEach((b) => {
    b.classList.remove("ring-2", "ring-primaryNav", "bg-primaryNav/10");
    b.setAttribute("aria-checked", "false");
  });
  el("cardFields").classList.add("hidden");
  el("payBtn").disabled = true;
  el("payBtn").textContent = "Оплатити";
  payError("");
  showPayPart("payStep");
  el("payModal").classList.remove("hidden");
}

function closePayModal() {
  el("payModal").classList.add("hidden");
}

// перевірка номера картки (алгоритм Луна)
function luhnOk(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

function validateCard() {
  const digits = el("cardNumber").value.replace(/\D/g, "");
  if (digits.length !== 16 || !luhnOk(digits)) return "Перевірте номер картки (16 цифр).";
  const m = el("cardExp").value.match(/^(\d{2})\/(\d{2})$/);
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12) return "Термін дії у форматі ММ/РР.";
  const expEnd = new Date(2000 + Number(m[2]), Number(m[1]), 1); // перший день наступного місяця
  if (expEnd <= new Date()) return "Термін дії картки минув.";
  if (!/^\d{3}$/.test(el("cardCvv").value)) return "CVV — 3 цифри.";
  return null;
}

// форматування полів картки під час введення
el("cardNumber").addEventListener("input", (e) => {
  const d = e.target.value.replace(/\D/g, "").slice(0, 16);
  e.target.value = d.replace(/(\d{4})(?=\d)/g, "$1 ");
});
el("cardExp").addEventListener("input", (e) => {
  const d = e.target.value.replace(/\D/g, "").slice(0, 4);
  e.target.value = d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
});
el("cardCvv").addEventListener("input", (e) => {
  e.target.value = e.target.value.replace(/\D/g, "").slice(0, 3);
});

// помилка зникає, щойно людина починає виправляти поле
for (const id of ["cardNumber", "cardExp", "cardCvv"]) el(id).addEventListener("input", () => payError(""));

document.querySelectorAll(".pay-method").forEach((b) => {
  b.setAttribute("role", "radio");
  b.addEventListener("click", () => selectMethod(b.dataset.method));
});

el("payBtn").addEventListener("click", async () => {
  if (!payMethod) return payError("Оберіть спосіб оплати.");
  const payment = { method: payMethod };
  if (payMethod === "card") {
    const err = validateCard();
    if (err) return payError(err);
    payment.last4 = el("cardNumber").value.replace(/\D/g, "").slice(-4); // лише останні 4 цифри
  }
  payError("");
  showPayPart("payProcessing");
  await new Promise((r) => setTimeout(r, 1500)); // імітація обробки платежу
  try {
    await openBarrier("exit", payment);
    showPayPart("payDone");
    flashButton(el("openExitBtn"), "Відкривається…", 4000);
    setTimeout(closePayModal, 3000);
  } catch (err) {
    showPayPart("payStep");
    payError(err.message);
  }
});

el("openExitBtn").addEventListener("click", openPayModal);
el("payClose").addEventListener("click", closePayModal);
el("payModal").addEventListener("click", (e) => { if (e.target.id === "payModal") closePayModal(); });

let currentPeriod = "day";

const periodLabels = {
  day: "За останні 24 год",
  week: "За останні 7 днів",
  month: "За останні 30 днів",
};

function formatDuration(minutes) {
  if (minutes < 60) return `${minutes} хв`;
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins > 0 ? `${hrs} год ${mins} хв` : `${hrs} год`;
}

async function fetchStats() {
  try {
    const res = await fetch(`/api/parking/stats?period=${currentPeriod}`);
    if (!res.ok) return;

    const data = await res.json();

    const dot = document.getElementById("statusDot");
    const text = document.getElementById("statusText");
    if (data.isOnline) {
      dot.classList.replace("bg-occupiedSpace", "bg-availableSpace");
      text.textContent = "Онлайн";
    } else {
      dot.classList.replace("bg-availableSpace", "bg-occupiedSpace");
      text.textContent = "Офлайн";
    }

    document.getElementById("occupancyPct").textContent = `${data.occupancyPct}%`;
    document.getElementById("totalCars").textContent = `${data.totalCars} авто`;
    document.getElementById("periodLabel").textContent = periodLabels[currentPeriod];
    document.getElementById("avgDuration").textContent = formatDuration(data.avgDurationMin);
    document.getElementById("peakHour").textContent = data.peakHour;
    document.getElementById("peakSub").textContent = `${data.peakCount} з 6 зайнято`;

    const chartEl = document.getElementById("hourlyChart");
    chartEl.innerHTML = data.chart
      .map((bar) => {
        const heightPx = Math.max(Math.round((bar.count / 6) * 96), 8);
        let colorClass = "bg-primaryNav";
        let numColor = "text-primaryNav";

        if (bar.count >= 6) {
          colorClass = "bg-occupiedSpace";
          numColor = "text-occupiedSpace";
        } else if (bar.count >= 5) {
          colorClass = "bg-primaryHead";
          numColor = "text-primaryHead";
        } else if (bar.count <= 1 && bar.count > 0) {
          colorClass = "bg-availableSpace";
          numColor = "text-availableSpace";
        } else if (bar.count === 0) {
          colorClass = "bg-primaryHead/20";
          numColor = "text-primaryHead/50";
        }

        return `
          <div class="flex flex-col items-center gap-1">
            <span class="text-[10px] font-bold ${numColor}">${bar.count}</span>
            <div class="w-full ${colorClass} rounded-t-md transition-all" style="height: ${heightPx}px"></div>
            <span class="text-[10px] text-primaryHead/70">${bar.label}</span>
          </div>
        `;
      })
      .join("");
  } catch (err) {
    console.error("Помилка завантаження статистики:", err);
  }
}

document.querySelectorAll(".period-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    currentPeriod = btn.dataset.period;

    document.querySelectorAll(".period-btn").forEach((b) => {
      b.classList.remove("bg-primaryHead", "text-background", "shadow-sm");
      b.classList.add("text-primaryHead");
    });

    btn.classList.add("bg-primaryHead", "text-background", "shadow-sm");
    btn.classList.remove("text-primaryHead");

    fetchStats();
  });
});

fetchStats();
setInterval(fetchStats, 5000);
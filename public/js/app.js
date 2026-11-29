async function fetchParkingStatus() {
  try {
    const response = await fetch("/api/parking/status");
    if (!response.ok) return;

    const data = await response.json();

    document.getElementById("freeCount").textContent = data.freeCount;
    document.getElementById("occupiedCount").textContent = data.occupiedCount;

    const statusDot = document.getElementById("statusDot");
    const statusText = document.getElementById("statusText");
    if (data.isOnline) {
      statusDot.classList.replace("bg-occupiedSpace", "bg-availableSpace");
      statusText.textContent = "Онлайн";
    } else {
      statusDot.classList.replace("bg-availableSpace", "bg-occupiedSpace");
      statusText.textContent = "Офлайн";
    }

    for (const [spotId, isOccupied] of Object.entries(data.spots)) {
      const spotEl = document.getElementById(`spot-${spotId}`);
      if (!spotEl) continue;

      if (isOccupied) {
        spotEl.classList.remove("bg-availableSpace/30", "border-availableSpace", "bg-secondaryNav/25", "border-primaryNav");
        spotEl.classList.add("bg-occupiedSpace/30", "border-occupiedSpace");
      } else {
        spotEl.classList.remove("bg-occupiedSpace/30", "border-occupiedSpace", "bg-secondaryNav/25", "border-primaryNav");
        spotEl.classList.add("bg-availableSpace/30", "border-availableSpace");
      }
    }
  } catch (error) {
    console.error("Помилка отримання даних парковки:", error);
  }
}

fetchParkingStatus();
setInterval(fetchParkingStatus, 2000);

"use strict";

/* ==============================
   PAYMENT CALCULATOR
   MILITARY EDITION
================================ */

const STORAGE_KEY = "payment_calculator_military_v1";

const YEAR_FROM = 2026;
const YEAR_TO = 2050;

const MONTHS = [
  "СІЧЕНЬ",
  "ЛЮТИЙ",
  "БЕРЕЗЕНЬ",
  "КВІТЕНЬ",
  "ТРАВЕНЬ",
  "ЧЕРВЕНЬ",
  "ЛИПЕНЬ",
  "СЕРПЕНЬ",
  "ВЕРЕСЕНЬ",
  "ЖОВТЕНЬ",
  "ЛИСТОПАД",
  "ГРУДЕНЬ"
];

const $ = id => document.getElementById(id);

let data = loadData();

let selectedYear = data.year;
let selectedMonth = new Date().getFullYear() >= YEAR_FROM
  ? new Date().getMonth()
  : 0;

let selectedDay = 1;

/* ==============================
   DATA
================================ */

function emptyData() {
  return {
    year: YEAR_FROM,
    records: {},
    overrides: {},
    history: [],
    overrideUpdatedAt: {}
  };
}

function loadData() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);

    if (!saved) return emptyData();

    const parsed = JSON.parse(saved);

    return {
      year: Number(parsed.year) >= YEAR_FROM
        ? Number(parsed.year)
        : YEAR_FROM,
      records: parsed.records || {},
      overrides: parsed.overrides || {},
      history: Array.isArray(parsed.history)
        ? parsed.history
        : [],
      overrideUpdatedAt: parsed.overrideUpdatedAt || {}
    };
  } catch (error) {
    return emptyData();
  }
}

function saveData() {
  data.year = selectedYear;

  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(data)
    );
    if (window.PAYMENT_SYNC) {
      window.PAYMENT_SYNC.saveLocal(data).catch(error => console.error("IndexedDB save failed:", error));
      window.PAYMENT_SYNC.schedule();
    }
  } catch (error) {
    alert("ПОМИЛКА ЗБЕРЕЖЕННЯ ДАНИХ");
  }
}

/* ==============================
   HELPERS
================================ */

function monthKey(year, month) {
  return `${year}-${String(month + 1).padStart(2, "0")}`;
}

function dateKey(year, month, day) {
  return `${monthKey(year, month)}-${String(day).padStart(2, "0")}`;
}

function money(value) {
  return Number(value || 0).toLocaleString("uk-UA", {
    maximumFractionDigits: 2
  });
}

function getDaysInMonth(year, month) {
  return new Date(year, month + 1, 0).getDate();
}

function getRecord(year, month, day) {
  return data.records[dateKey(year, month, day)] || null;
}

function getDayAmount(record) {
  return record ? Number(record.amount || 0) : 0;
}

function getMonthTotal(year, month) {
  const key = monthKey(year, month);

  if (Object.prototype.hasOwnProperty.call(data.overrides, key)) {
    return Number(data.overrides[key]) || 0;
  }

  let total = 0;
  const days = getDaysInMonth(year, month);

  for (let day = 1; day <= days; day++) {
    total += getDayAmount(getRecord(year, month, day));
  }

  return total;
}

function getAnnualTotal(year) {
  let total = 0;

  for (let month = 0; month < 12; month++) {
    total += getMonthTotal(year, month);
  }

  return total;
}

function addHistory(date, description) {
  data.history.unshift({
    id: (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`),
    date,
    description,
    createdAt: new Date().toISOString()
  });

  data.history = data.history.slice(0, 500);
}

function updateMonthAfterDayChange(year, month) {
  // Після зміни дня ручна місячна корекція скасовується.
  const key = monthKey(year, month);
  delete data.overrides[key];
  // Tombstone timestamp tells the cloud to remove an older manual override.
  data.overrideUpdatedAt[key] = new Date().toISOString();
}

/* ==============================
   YEAR SELECTOR
================================ */

function initYears() {
  const select = $("yearSelect");
  select.innerHTML = "";

  for (let year = YEAR_FROM; year <= YEAR_TO; year++) {
    const option = document.createElement("option");
    option.value = year;
    option.textContent = year;
    select.appendChild(option);
  }

  select.value = selectedYear;
}

$("yearSelect").addEventListener("change", event => {
  selectedYear = Number(event.target.value);
  data.year = selectedYear;

  selectedMonth = selectedYear === new Date().getFullYear()
    ? new Date().getMonth()
    : 0;

  saveData();
  renderMainScreen();
});

/* ==============================
   MAIN SCREEN
================================ */

function renderMainScreen() {
  $("monthsScreen").classList.remove("screen-hidden");
  $("monthScreen").classList.add("screen-hidden");

  $("yearSelect").value = selectedYear;

  $("annualTotal").textContent = money(
    getAnnualTotal(selectedYear)
  );

  $("monthsGrid").innerHTML = "";

  MONTHS.forEach((monthName, monthIndex) => {
    const card = document.createElement("button");

    card.className = "month-card";

    if (
      selectedYear === new Date().getFullYear() &&
      monthIndex === new Date().getMonth()
    ) {
      card.classList.add("current");
    }

    card.innerHTML = `
      <span class="month-card-name">${monthName}</span>
      <span class="month-card-amount">
        ${money(getMonthTotal(selectedYear, monthIndex))}
      </span>
      <span class="month-card-unit">ГРИВЕНЬ</span>
      <span class="month-card-arrow"> →</span>
    `;

    card.addEventListener("click", () => {
      openMonth(monthIndex);
    });

    $("monthsGrid").appendChild(card);
  });
}

/* ==============================
   OPEN / CLOSE MONTH
================================ */

function openMonth(monthIndex) {
  selectedMonth = monthIndex;

  const days = getDaysInMonth(selectedYear, selectedMonth);

  selectedDay = Math.min(
    selectedDay,
    days
  );

  $("monthsScreen").classList.add("screen-hidden");
  $("monthScreen").classList.remove("screen-hidden");

  renderMonthScreen();
}

$("backToMonths").addEventListener("click", () => {
  renderMainScreen();
});

/* ==============================
   MONTH SCREEN
================================ */

function renderMonthScreen() {
  $("currentMonthName").textContent =
    `${MONTHS[selectedMonth]} ${selectedYear}`;

  $("monthTotal").textContent = money(
    getMonthTotal(selectedYear, selectedMonth)
  );

  renderCalendar();
  renderSelectedDay();
  renderHistory();
}

/* ==============================
   CALENDAR
================================ */

function renderCalendar() {
  const calendar = $("calendarDays");
  calendar.innerHTML = "";

  const firstDay = new Date(
    selectedYear,
    selectedMonth,
    1
  ).getDay();

  // Понеділок = 0
  const offset = (firstDay + 6) % 7;

  const daysInMonth = getDaysInMonth(
    selectedYear,
    selectedMonth
  );

  for (let i = 0; i < offset; i++) {
    const empty = document.createElement("div");
    calendar.appendChild(empty);
  }

  const today = new Date();

  for (let day = 1; day <= daysInMonth; day++) {
    const record = getRecord(
      selectedYear,
      selectedMonth,
      day
    );

    const button = document.createElement("button");

    button.className = "calendar-day";
    button.textContent = day;

    if (record) {
      button.classList.add(record.status);
      const indicator = document.createElement("span");
      indicator.className = "day-indicator";
      button.appendChild(indicator);
    }

    if (day === selectedDay) {
      button.classList.add("selected");
    }

    if (
      selectedYear === today.getFullYear() &&
      selectedMonth === today.getMonth() &&
      day === today.getDate()
    ) {
      button.classList.add("today");
    }

    button.addEventListener("click", () => {
      selectedDay = day;
      renderCalendar();
      renderSelectedDay();
    });

    calendar.appendChild(button);
  }
}

/* ==============================
   SELECTED DAY
================================ */

function renderSelectedDay() {
  const record = getRecord(
    selectedYear,
    selectedMonth,
    selectedDay
  );

  $("selectedDate").textContent =
    `${String(selectedDay).padStart(2, "0")}.` +
    `${String(selectedMonth + 1).padStart(2, "0")}.` +
    `${selectedYear}`;

  const status = $("selectedDayStatus");

  if (!record) {
    status.textContent = "ОПЕРАЦІЮ НЕ ВИБРАНО";
    return;
  }

  const labels = {
    "paid-1000": "ВИПЛАТА 1000 ₴",
    "paid-3333": "ВИПЛАТА 3333 ₴",
    "mission-cancelled": "МІСІЮ СКАСОВАНО — 1000 ₴",
    "cancelled": "ВІДМІНА — 0 ₴"
  };

  status.textContent = labels[record.status] || "ОПЕРАЦІЮ ЗАПИСАНО";
}

/* ==============================
   PAYMENT ACTIONS
================================ */

function setPayment(amount, status, description) {
  const key = dateKey(
    selectedYear,
    selectedMonth,
    selectedDay
  );

  data.records[key] = {
    amount,
    status,
    updatedAt: new Date().toISOString()
  };

  updateMonthAfterDayChange(
    selectedYear,
    selectedMonth
  );

  addHistory(key, description);

  saveData();
  renderMonthScreen();
}

$("btn1000").addEventListener("click", () => {
  setPayment(
    1000,
    "paid-1000",
    "ВИПЛАТА 1000 ₴"
  );
});

$("btn3333").addEventListener("click", () => {
  setPayment(
    3333,
    "paid-3333",
    "ВИПЛАТА 3333 ₴"
  );
});

$("btnCancel").addEventListener("click", () => {
  const record = getRecord(
    selectedYear,
    selectedMonth,
    selectedDay
  );

  if (
    !record ||
    record.status !== "paid-3333"
  ) {
    alert("СКАСУВАТИ МІСІЮ МОЖНА ЛИШЕ ПІСЛЯ ОПЕРАЦІЇ 3333 ₴");
    return;
  }

  const key = dateKey(
    selectedYear,
    selectedMonth,
    selectedDay
  );

  data.records[key] = {
    amount: 1000,
    status: "mission-cancelled",
    previousAmount: 3333,
    updatedAt: new Date().toISOString()
  };

  updateMonthAfterDayChange(
    selectedYear,
    selectedMonth
  );

  addHistory(key, "СКАСУВАННЯ МІСІЇ: 3333 → 1000 ₴");

  saveData();
  renderMonthScreen();
});

$("btnZero").addEventListener("click", () => {
  const key = dateKey(
    selectedYear,
    selectedMonth,
    selectedDay
  );

  const oldRecord = getRecord(
    selectedYear,
    selectedMonth,
    selectedDay
  );

  data.records[key] = {
    amount: 0,
    status: "cancelled",
    previousAmount: oldRecord
      ? oldRecord.amount
      : 0,
    updatedAt: new Date().toISOString()
  };

  updateMonthAfterDayChange(
    selectedYear,
    selectedMonth
  );

  addHistory(key, "ВІДМІНА: 0 ₴");

  saveData();
  renderMonthScreen();
});

/* ==============================
   MONTH TOTAL MANUAL EDIT
================================ */

$("monthTotalButton").addEventListener("click", () => {
  const currentTotal = getMonthTotal(
    selectedYear,
    selectedMonth
  );

  const input = prompt(
    "ВВЕДІТЬ НОВУ ЗАГАЛЬНУ СУМУ МІСЯЦЯ:",
    String(currentTotal)
  );

  if (input === null) return;

  const normalized = input
    .trim()
    .replace(/\s/g, "")
    .replace(",", ".");

  const value = Number(normalized);

  if (
    normalized === "" ||
    !Number.isFinite(value) ||
    value < 0
  ) {
    alert("ВВЕДІТЬ КОРЕКТНУ СУМУ");
    return;
  }

  const overrideKey = monthKey(selectedYear, selectedMonth);
  data.overrides[overrideKey] = value;
  data.overrideUpdatedAt[overrideKey] = new Date().toISOString();

  addHistory(
    monthKey(selectedYear, selectedMonth),
    `РУЧНА КОРЕКЦІЯ МІСЯЦЯ: ${money(value)} ₴`
  );

  saveData();
  renderMonthScreen();
});

/* ==============================
   HISTORY
================================ */

function renderHistory() {
  const history = $("history");
  history.innerHTML = "";

  const prefix = monthKey(
    selectedYear,
    selectedMonth
  );

  const items = data.history.filter(item =>
    item.date.startsWith(prefix)
  );

  if (items.length === 0) {
    history.innerHTML =
      '<p class="empty-history">ОПЕРАЦІЙ ПОКИ НЕМАЄ</p>';
    return;
  }

  items.slice(0, 50).forEach(item => {
    const row = document.createElement("div");
    row.className = "history-item";

    const date = document.createElement("span");
    date.className = "history-date";
    date.textContent = item.date.split("-").reverse().join(".");

    const description = document.createElement("span");
    description.className = "history-description";
    description.textContent = item.description;

    row.appendChild(date);
    row.appendChild(description);

    history.appendChild(row);
  });
}

/* ==============================
   CONNECTION STATUS
================================ */

function updateConnectionStatus() {
  $("connectionStatus").textContent =
    navigator.onLine
      ? "SYSTEM READY"
      : "OFFLINE MODE";
}

window.addEventListener("online", updateConnectionStatus);
window.addEventListener("offline", updateConnectionStatus);

/* ==============================
   SERVICE WORKER
================================ */

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./service-worker.js")
      .catch(error => {
        console.log("SW registration error:", error);
      });
  });
}

/* ==============================
   START
================================ */

window.PAYMENT_APP_DATA = {
  get: () => data,
  replace: payload => {
    data = {
      year: Number(payload.year) || YEAR_FROM,
      records: payload.records || {},
      overrides: payload.overrides || {},
      overrideUpdatedAt: payload.overrideUpdatedAt || {},
      history: Array.isArray(payload.history) ? payload.history : []
    };
    selectedYear = data.year;
    selectedMonth = selectedYear === new Date().getFullYear() ? new Date().getMonth() : 0;
    selectedDay = 1;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (_) {}
    initYears();
    renderMainScreen();
  }
};

initYears();
updateConnectionStatus();
renderMainScreen();



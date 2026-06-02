const monthTitle = document.querySelector("#monthTitle");
const calendarGrid = document.querySelector("#calendarGrid");
const prevMonthButton = document.querySelector("#prevMonth");
const nextMonthButton = document.querySelector("#nextMonth");
const todayButton = document.querySelector("#todayButton");
const settingsButton = document.querySelector("#settingsButton");
const clearHistoryButton = document.querySelector("#clearHistoryButton");
const dialog = document.querySelector("#recordDialog");
const form = document.querySelector("#recordForm");
const dialogDate = document.querySelector("#dialogDate");
const tankOptions = document.querySelector("#tankOptions");
const clearButton = document.querySelector("#clearButton");
const closeDialogButton = document.querySelector("#closeDialog");
const settingsDialog = document.querySelector("#settingsDialog");
const settingsForm = document.querySelector("#settingsForm");
const settingsList = document.querySelector("#settingsList");
const addTankButton = document.querySelector("#addTankButton");
const closeSettingsButton = document.querySelector("#closeSettings");
const toast = document.querySelector("#toast");

const formatter = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" });
const RECORD_ACTIONS = [
  { key: "water", icon: "💧", label: "换水" },
  { key: "feed", icon: "🍞", label: "喂食" }
];
const today = new Date();
let visibleYear = today.getFullYear();
let visibleMonth = today.getMonth();
let selectedDate = "";
let records = {};
let tanks = [];
let abortController = null;
let toastTimer = 0;

function configuredTanks(value) {
  const available = new Set(tanks);
  return normalizeRecordItems(value).filter((tank) => available.has(tank.name));
}

function normalizeRecordItems(value) {
  if (Array.isArray(value)) {
    const byName = new Map();
    for (const item of value) {
      const parsed = typeof item === "object" && item
        ? {
            name: String(item.name || item.tank || item.value || "").trim(),
            water: Boolean(item.water),
            feed: Boolean(item.feed)
          }
        : parseRecordToken(item);
      if (!parsed.name) continue;
      const existing = byName.get(parsed.name);
      byName.set(parsed.name, {
        name: parsed.name,
        water: Boolean(parsed.water || existing?.water),
        feed: Boolean(parsed.feed || existing?.feed)
      });
    }
    return [...byName.values()];
  }
  if (!value) return [];
  return String(value)
    .split(/[、,，]+/)
    .map((item) => parseRecordToken(item))
    .filter((item) => item.name);
}

function parseRecordToken(value) {
  const raw = String(value || "").trim();
  return {
    name: raw.replace(/[💧🍞()（）\[\]【】]/g, "").trim(),
    water: raw.includes("💧"),
    feed: raw.includes("🍞")
  };
}

function describeRecordItem(item) {
  const actions = RECORD_ACTIONS.filter((action) => item[action.key]).map((action) => action.label);
  return actions.length ? `${item.name}，${actions.join("、")}` : item.name;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function dateKey(year, monthIndex, day) {
  return `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
}

function monthKey() {
  return `${visibleYear}-${pad(visibleMonth + 1)}`;
}

function currentMonthKey() {
  return `${today.getFullYear()}-${pad(today.getMonth() + 1)}`;
}

function showToast(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add("is-visible");
  toastTimer = setTimeout(() => {
    toast.classList.remove("is-visible");
  }, 1800);
}

function getCalendarDays(year, monthIndex) {
  const firstDay = new Date(year, monthIndex, 1);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const previousDays = (firstDay.getDay() + 6) % 7;
  const cells = [];

  for (let i = previousDays - 1; i >= 0; i -= 1) {
    const date = new Date(year, monthIndex, -i);
    cells.push({ date, outside: true });
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({ date: new Date(year, monthIndex, day), outside: false });
  }

  const trailing = (7 - (cells.length % 7)) % 7;
  for (let day = 1; day <= trailing; day += 1) {
    cells.push({ date: new Date(year, monthIndex + 1, day), outside: true });
  }

  return cells;
}

function createTankLabel(tank, record = null) {
  const row = document.createElement("div");
  const mainLabel = document.createElement("label");
  const input = document.createElement("input");
  const text = document.createElement("span");
  const actions = document.createElement("div");

  input.type = "checkbox";
  input.name = "tanks";
  input.value = tank;
  input.checked = Boolean(record);
  text.textContent = tank;
  text.className = "tank-label";
  mainLabel.className = "tank-main";

  actions.className = "action-toggle-group";
  for (const action of RECORD_ACTIONS) {
    const actionLabel = document.createElement("label");
    const actionInput = document.createElement("input");
    const actionIcon = document.createElement("span");

    actionLabel.className = "action-toggle";
    actionLabel.title = action.label;
    actionLabel.setAttribute("aria-label", `${tank} ${action.label}`);
    actionInput.type = "checkbox";
    actionInput.dataset.action = action.key;
    actionInput.checked = Boolean(record?.[action.key]);
    actionIcon.textContent = action.icon;
    actionIcon.setAttribute("aria-hidden", "true");
    actionLabel.append(actionInput, actionIcon);
    actions.appendChild(actionLabel);
  }

  row.className = "tank-option-row";
  mainLabel.append(input, text);
  row.append(mainLabel, actions);
  return row;
}

function renderTankOptions(selected = []) {
  const selectedMap = new Map(selected.map((item) => [item.name, item]));
  const fragment = document.createDocumentFragment();

  if (tanks.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "请先在设置中新增鱼缸";
    fragment.appendChild(empty);
  } else {
    for (const tank of tanks) {
      fragment.appendChild(createTankLabel(tank, selectedMap.get(tank)));
    }
  }

  tankOptions.replaceChildren(fragment);
}

function renderCalendar() {
  monthTitle.textContent = formatter.format(new Date(visibleYear, visibleMonth, 1));
  const fragment = document.createDocumentFragment();
  const todayKey = dateKey(today.getFullYear(), today.getMonth(), today.getDate());
  const todayTime = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();

  for (const item of getCalendarDays(visibleYear, visibleMonth)) {
    const year = item.date.getFullYear();
    const month = item.date.getMonth();
    const day = item.date.getDate();
    const key = dateKey(year, month, day);
    const isFuture = item.date.getTime() > todayTime;
    const button = document.createElement("button");
    const number = document.createElement("span");
    const dayRecords = configuredTanks(records[key]);

    button.type = "button";
    button.className = "day-cell";
    button.dataset.date = key;
    button.setAttribute("role", "gridcell");
    button.setAttribute("aria-label", `${key}${dayRecords.length ? `，${dayRecords.map(describeRecordItem).join("、")}` : ""}`);

    if (item.outside) button.classList.add("is-outside");
    if (item.date.getDay() === 0 || item.date.getDay() === 6) button.classList.add("is-weekend");
    if (isFuture) {
      button.classList.add("is-future");
      button.disabled = true;
      button.setAttribute("aria-disabled", "true");
    }
    if (key === todayKey) button.classList.add("is-today");
    if (dayRecords.length) button.classList.add("has-record");

    number.className = "day-number";
    number.textContent = day;
    button.appendChild(number);

    if (dayRecords.length) {
      const badge = document.createElement("span");
      badge.className = "tank-badge";
      for (const tank of dayRecords) {
        const item = document.createElement("span");
        const name = document.createElement("span");
        const iconGroup = document.createElement("span");
        item.className = "tank-pill";
        name.className = "tank-pill-name";
        name.textContent = tank.name;
        iconGroup.className = "tank-icons";
        for (const action of RECORD_ACTIONS) {
          if (!tank[action.key]) continue;
          const icon = document.createElement("span");
          icon.textContent = action.icon;
          icon.title = action.label;
          icon.setAttribute("aria-hidden", "true");
          iconGroup.appendChild(icon);
        }
        item.append(name, iconGroup);
        badge.appendChild(item);
      }
      button.appendChild(badge);
    }

    if (key === todayKey) {
      const todayChip = document.createElement("span");
      todayChip.className = "today-chip";
      todayChip.textContent = "今天";
      button.appendChild(todayChip);
    }

    fragment.appendChild(button);
  }

  calendarGrid.replaceChildren(fragment);
}

async function loadMonth() {
  if (abortController) abortController.abort();
  abortController = new AbortController();

  try {
    const response = await fetch(`/api/records?month=${monthKey()}`, {
      signal: abortController.signal,
      headers: { Accept: "application/json" }
    });
    if (!response.ok) throw new Error("读取月份数据失败");
    const data = await response.json();
    records = data.records || {};
    tanks = data.tanks || tanks;
    renderCalendar();
  } catch (error) {
    if (error.name === "AbortError") return;
    showToast(error.message || "读取数据失败");
  }
}

async function loadTanks() {
  try {
    const response = await fetch("/api/tanks", {
      headers: { Accept: "application/json" }
    });
    if (!response.ok) throw new Error("读取鱼缸设置失败");
    const data = await response.json();
    tanks = data.tanks || [];
    renderCalendar();
  } catch (error) {
    showToast(error.message || "读取鱼缸设置失败");
  }
}

function openDialog(date) {
  selectedDate = date;
  dialogDate.textContent = date;
  form.reset();
  const current = configuredTanks(records[date]);
  renderTankOptions(current);
  clearButton.hidden = current.length === 0;
  dialog.showModal();
}

function closeDialog() {
  dialog.close();
}

function shiftMonth(delta) {
  const next = new Date(visibleYear, visibleMonth + delta, 1);
  visibleYear = next.getFullYear();
  visibleMonth = next.getMonth();
  records = {};
  renderCalendar();
  loadMonth();
}

function createSettingsRow(name = "", previousName = "") {
  const row = document.createElement("div");
  const input = document.createElement("input");
  const removeButton = document.createElement("button");

  row.className = "settings-row";
  input.type = "text";
  input.name = "tankName";
  input.value = name;
  input.placeholder = "鱼缸名称";
  input.maxLength = 20;
  input.dataset.previousName = previousName || name;
  removeButton.type = "button";
  removeButton.className = "remove-tank-button";
  removeButton.textContent = "删除";
  removeButton.addEventListener("click", () => row.remove());
  row.append(input, removeButton);
  return row;
}

function renderSettingsList() {
  const fragment = document.createDocumentFragment();
  for (const tank of tanks) {
    fragment.appendChild(createSettingsRow(tank));
  }
  settingsList.replaceChildren(fragment);
}

function openSettingsDialog() {
  renderSettingsList();
  settingsDialog.showModal();
}

function closeSettingsDialog() {
  settingsDialog.close();
}

function collectSettingsRows() {
  const seen = new Set();
  const rows = [];
  for (const input of settingsList.querySelectorAll('input[name="tankName"]')) {
    const name = input.value.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    rows.push({ name, previousName: input.dataset.previousName || "" });
  }
  return rows;
}

function collectRecordItems() {
  const rows = [];
  for (const row of tankOptions.querySelectorAll(".tank-option-row")) {
    const tankInput = row.querySelector('input[name="tanks"]');
    if (!tankInput?.checked) continue;
    rows.push({
      name: tankInput.value,
      water: row.querySelector('input[data-action="water"]')?.checked || false,
      feed: row.querySelector('input[data-action="feed"]')?.checked || false
    });
  }
  return rows;
}

calendarGrid.addEventListener("click", (event) => {
  const day = event.target.closest(".day-cell");
  if (!day || day.disabled) return;

  const [year, month] = day.dataset.date.split("-").map(Number);
  if (year !== visibleYear || month !== visibleMonth + 1) {
    visibleYear = year;
    visibleMonth = month - 1;
    loadMonth().then(() => openDialog(day.dataset.date));
    return;
  }

  openDialog(day.dataset.date);
});

prevMonthButton.addEventListener("click", () => shiftMonth(-1));
nextMonthButton.addEventListener("click", () => shiftMonth(1));
todayButton.addEventListener("click", () => {
  visibleYear = today.getFullYear();
  visibleMonth = today.getMonth();
  loadMonth();
});
settingsButton.addEventListener("click", openSettingsDialog);
clearHistoryButton.addEventListener("click", async () => {
  const keepMonth = currentMonthKey();
  const monthLabel = formatter.format(new Date(today.getFullYear(), today.getMonth(), 1));
  const confirmed = window.confirm(`确认清空历史数据吗？\n\n将只保留 ${monthLabel}（${keepMonth}）的数据，其他月份数据会被删除，此操作不可恢复。`);
  if (!confirmed) return;

  try {
    const response = await fetch(`/api/records?keepMonth=${encodeURIComponent(keepMonth)}`, {
      method: "DELETE",
      headers: { Accept: "application/json" }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || "清空失败");
    }

    visibleYear = today.getFullYear();
    visibleMonth = today.getMonth();
    await loadMonth();
    showToast(data.removed ? `已清除 ${data.removed} 条旧数据` : "没有旧数据需要清除");
  } catch (error) {
    showToast(error.message || "清空失败");
  }
});
closeDialogButton.addEventListener("click", closeDialog);
closeSettingsButton.addEventListener("click", closeSettingsDialog);
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) closeDialog();
});
settingsDialog.addEventListener("click", (event) => {
  if (event.target === settingsDialog) closeSettingsDialog();
});
addTankButton.addEventListener("click", () => {
  const row = createSettingsRow();
  settingsList.appendChild(row);
  row.querySelector("input").focus();
});

tankOptions.addEventListener("change", (event) => {
  const target = event.target;
  const row = target.closest(".tank-option-row");
  if (!row) return;

  const tankInput = row.querySelector('input[name="tanks"]');
  if (target === tankInput && !tankInput.checked) {
    for (const actionInput of row.querySelectorAll('input[data-action]')) {
      actionInput.checked = false;
    }
    return;
  }

  if (target.dataset.action) {
    tankInput.checked = true;
  }
});

settingsForm.addEventListener("submit", async (event) => {
  const action = event.submitter?.value;
  if (action !== "save") return;
  event.preventDefault();

  const nextTanks = collectSettingsRows();

  try {
    const response = await fetch("/api/tanks", {
      method: "PUT",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ tanks: nextTanks })
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "保存设置失败");
    }
    const data = await response.json();
    tanks = data.tanks || [];
    settingsDialog.close();
    await loadMonth();
    showToast("设置已保存");
  } catch (error) {
    showToast(error.message || "保存设置失败");
  }
});

form.addEventListener("submit", async (event) => {
  const action = event.submitter?.value;
  if (action !== "save") return;
  event.preventDefault();

  const selectedTanks = collectRecordItems();
  if (selectedTanks.length === 0) {
    showToast("请选择至少一个鱼缸");
    return;
  }

  try {
    const response = await fetch("/api/records", {
      method: "PUT",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ date: selectedDate, records: selectedTanks })
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "保存失败");
    }
    records[selectedDate] = selectedTanks;
    dialog.close();
    renderCalendar();
    showToast("已保存");
  } catch (error) {
    showToast(error.message || "保存失败");
  }
});

clearButton.addEventListener("click", async () => {
  try {
    const response = await fetch(`/api/records/${encodeURIComponent(selectedDate)}`, {
      method: "DELETE",
      headers: { Accept: "application/json" }
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "清除失败");
    }
    delete records[selectedDate];
    dialog.close();
    renderCalendar();
    showToast("已清除");
  } catch (error) {
    showToast(error.message || "清除失败");
  }
});

loadTanks().then(loadMonth);

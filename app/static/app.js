const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const palette = ["#9dc966", "#8075bf", "#e7ae6a", "#69a9a0", "#d27d6b", "#86a5d6", "#b4a1bf", "#d3ca70"];
const assetTypeNames = { accion: "Acción", etf: "ETF", fondo: "Fondo", alternativo: "Alternativo" };
let authMode = "signup";
let currentUser = "";
let overviewData = { portfolios: [], assets: [], asset_types: [], asset_catalog: [], strategies: [], total_value: 0 };
let transactions = [];
let dividends = [];
let assetCategories = {};
let timelineTransactionsByDate = new Map();
let dividendEventsByDate = new Map();
let filteredDividendRows = [];
let dividendCalendarMonth = null;
let selectedDividendDate = null;
let compositionChart;
let historyChart;
let dividendTickerChart;
let dividendCumulativeChart;
let selectedPortfolioId = null;
let expandedPortfolioId = null;
let toastTimer;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function money(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(Number(value));
}

function number(value, digits = 4) {
  return new Intl.NumberFormat("es-ES", { maximumFractionDigits: digits }).format(Number(value) || 0);
}

function signedPercent(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return `${Number(value) >= 0 ? "+" : ""}${number(value, 2)}%`;
}

function showToast(message, error = false) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.toggle("error", error);
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3200);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  if (!response.ok) {
    let message = "Ha ocurrido un error. Inténtalo de nuevo.";
    try {
      const body = await response.json();
      message = Array.isArray(body.detail)
        ? body.detail.map((item) => item.msg).join(". ")
        : body.detail || message;
    } catch { /* The response did not contain a JSON error body. */ }
    throw new Error(message);
  }
  if (response.status === 204) return null;
  return response.json();
}

function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === "signup";
  $("#auth-kicker").textContent = signup ? "TU ESPACIO PRIVADO" : "QUÉ BUENO VERTE";
  $("#auth-title").textContent = signup ? "Empieza a verlo claro." : "Vuelve a tu espacio.";
  $("#auth-description").textContent = signup
    ? "Crea tu cuenta para empezar a seguir tus inversiones."
    : "Inicia sesión para consultar tus carteras.";
  $("#auth-submit").innerHTML = signup ? "Crear cuenta <span>↗</span>" : "Iniciar sesión <span>↗</span>";
  $("#switch-copy").textContent = signup ? "¿Ya tienes una cuenta?" : "¿Todavía no tienes cuenta?";
  $("#auth-switch").textContent = signup ? "Inicia sesión" : "Crea una cuenta";
  const password = $("#auth-form").elements.password;
  password.autocomplete = signup ? "new-password" : "current-password";
  password.minLength = signup ? 8 : 1;
  $("#password-hint").classList.toggle("hidden", !signup);
}

function openAuth(mode) {
  setAuthMode(mode);
  $("#auth-modal").classList.remove("hidden");
  $("#auth-form").elements.email.focus();
}

function closeModals() {
  $("#auth-modal").classList.add("hidden");
  $("#form-modal").classList.add("hidden");
}

async function enterApp(email) {
  currentUser = email;
  $("#user-email").textContent = email;
  $("#landing").classList.add("hidden");
  $("#app-shell").classList.remove("hidden");
  closeModals();
  await loadWorkspace();
}

async function loadWorkspace() {
  const [overview, transactionRows, dividendRows] = await Promise.all([
    api("/api/overview"),
    api("/api/transactions"),
    api("/api/dividends"),
  ]);
  overviewData = overview;
  transactions = transactionRows;
  dividends = dividendRows;
  renderOverview();
  renderTransactions();
  renderDividends();
  populatePortfolioFilters();
}

function renderSidebarPortfolios() {
  $("#sidebar-portfolios").innerHTML = overviewData.portfolios.map((portfolio) => {
    const expanded = portfolio.id === expandedPortfolioId;
    return `
      <div class="sidebar-portfolio-group">
        <button class="portfolio-nav${expanded ? " active" : ""}" data-select-portfolio="${portfolio.id}" aria-expanded="${expanded}">
          <i></i><span class="portfolio-nav-name">${esc(portfolio.name)}</span><span class="portfolio-nav-chevron">${expanded ? "⌄" : "›"}</span>
        </button>
        ${expanded ? `<div class="portfolio-submenu"><button class="portfolio-subnav" type="button" data-open-positions="${portfolio.id}"><span>↳</span> Posiciones <small>${portfolio.positions.length}</small></button></div>` : ""}
      </div>
    `;
  }).join("");
}

function renderOverview() {
  $("#total-value").textContent = money(overviewData.total_value);
  $("#donut-total").textContent = money(overviewData.total_value);
  $("#portfolio-count").textContent = overviewData.portfolios.length;
  const positions = overviewData.portfolios.flatMap((portfolio) => portfolio.positions);
  assetCategories = Object.fromEntries(
    (overviewData.asset_catalog || []).map((asset) => [asset.ticker, asset.asset_type])
  );
  $("#asset-count").textContent = positions.length;
  $("#strategy-count").textContent = new Set(overviewData.portfolios.map((portfolio) => portfolio.strategy)).size;
  $("#empty-portfolios").classList.toggle("hidden", overviewData.portfolios.length > 0);
  $("#portfolio-list").classList.toggle("hidden", overviewData.portfolios.length === 0);
  $("#portfolio-list").innerHTML = overviewData.portfolios.map((portfolio) => `
    <div class="portfolio-card-row">
      <div class="portfolio-card-name"><span class="portfolio-symbol">${esc(portfolio.name.slice(0, 1).toUpperCase())}</span><span><b>${esc(portfolio.name)}</b><small>${esc(portfolio.strategy)} · ${portfolio.positions.length} activos</small></span></div>
      <span class="portfolio-amount">${money(portfolio.value)}</span>
      <button class="portfolio-arrow" data-open-portfolio="${portfolio.id}" aria-label="Ver cartera ${esc(portfolio.name)}">→</button>
    </div>
  `).join("");
  const missing = overviewData.quotes_unavailable || [];
  const stale = overviewData.quotes_stale || [];
  const warnings = [];
  if (missing.length) {
    warnings.push(`No hay una cotización disponible para: ${missing.join(", ")}.`);
  }
  if (stale.length) {
    warnings.push(`Mostrando el último precio guardado para: ${stale.join(", ")}; puede no ser actual.`);
  }
  $("#quote-warning").classList.toggle("hidden", warnings.length === 0);
  $("#quote-warning").textContent = warnings.join(" ");
  renderComposition();
  if (selectedPortfolioId && !overviewData.portfolios.some((item) => item.id === selectedPortfolioId)) {
    $("#selected-portfolio").classList.add("hidden");
    selectedPortfolioId = null;
  }
  if (expandedPortfolioId && !overviewData.portfolios.some((item) => item.id === expandedPortfolioId)) {
    expandedPortfolioId = null;
  }
  renderSidebarPortfolios();
  if (selectedPortfolioId) openPortfolio(selectedPortfolioId);
}

function renderComposition() {
  const type = $("#composition-type").value;
  const rows = overviewData[type] || [];
  const colors = rows.map((_, index) => palette[index % palette.length]);
  const legend = $("#composition-legend");
  legend.innerHTML = rows.length ? rows.slice(0, 6).map((row, index) => `
    <div class="legend-row"><i class="legend-dot" style="background:${colors[index]}"></i><span>${esc(type === "asset_types" ? assetTypeNames[row.name] || row.name : row.name)}</span><b>${money(row.value)}</b></div>
  `).join("") : `<div class="empty-state">Añade activos para ver la distribución de tu cartera.</div>`;
  if (typeof Chart === "undefined") return;
  if (compositionChart) compositionChart.destroy();
  compositionChart = new Chart($("#composition-chart"), {
    type: "doughnut",
    data: {
      labels: rows.map((row) => type === "asset_types" ? assetTypeNames[row.name] || row.name : row.name),
      datasets: [{ data: rows.map((row) => row.value), backgroundColor: colors, borderWidth: 0, hoverOffset: 4 }],
    },
    options: { cutout: "76%", plugins: { legend: { display: false }, tooltip: { callbacks: { label: (context) => `${context.label}: ${money(context.raw)}` } } } },
  });
}

async function openPortfolio(id) {
  selectedPortfolioId = Number(id);
  const portfolio = overviewData.portfolios.find((item) => item.id === selectedPortfolioId);
  if (!portfolio) return;
  expandedPortfolioId = selectedPortfolioId;
  renderSidebarPortfolios();
  $("#selected-portfolio").classList.remove("hidden");
  $("#selected-title").textContent = portfolio.name;
  $("#selected-strategy").textContent = `Estrategia · ${portfolio.strategy}`;
  $("#selected-invested").textContent = money(portfolio.invested_value);
  $("#selected-value").textContent = money(portfolio.value);
  $("#selected-gain").textContent = money(portfolio.unrealized_gain);
  $("#selected-gain-percent").textContent = signedPercent(portfolio.unrealized_gain_percent);
  const profitabilityComplete = portfolio.profitability_complete !== false;
  $("#selected-gain-label").textContent = profitabilityComplete
    ? "REVALORIZACIÓN DE ACTIVOS"
    : "REVALORIZACIÓN PARCIAL";
  $("#selected-gain-description").textContent = profitabilityComplete
    ? "Valor actual menos coste de compra"
    : "Calculada solo con posiciones con cotización disponible";
  $("#selected-gain").classList.toggle("change-up", portfolio.unrealized_gain > 0);
  $("#selected-gain").classList.toggle("change-down", portfolio.unrealized_gain < 0);
  $("#selected-gain-percent").classList.toggle("change-up", portfolio.unrealized_gain_percent > 0);
  $("#selected-gain-percent").classList.toggle("change-down", portfolio.unrealized_gain_percent < 0);
  $("#selected-total-return").textContent = money(portfolio.total_return);
  $("#selected-total-return-percent").textContent = signedPercent(portfolio.total_return_percent);
  $("#selected-total-return-label").textContent = profitabilityComplete
    ? "REVALORIZACIÓN + DIVIDENDOS"
    : "REVALORIZACIÓN + DIVIDENDOS (PARCIAL)";
  $("#selected-total-return-description").textContent =
    `${money(portfolio.dividends_received)} en dividendos · sin ventas realizadas`;
  $("#selected-total-return").classList.toggle("change-up", portfolio.total_return > 0);
  $("#selected-total-return").classList.toggle("change-down", portfolio.total_return < 0);
  $("#selected-total-return-percent").classList.toggle("change-up", portfolio.total_return_percent > 0);
  $("#selected-total-return-percent").classList.toggle("change-down", portfolio.total_return_percent < 0);
  $("#position-list").innerHTML = portfolio.positions.length ? portfolio.positions.map((position) => {
    const change = position.change_percent;
    const changeClass = change === null ? "" : change >= 0 ? "change-up" : "change-down";
    const assetType = assetTypeNames[position.asset_type] || "Acción";
    return `<div class="position-row">
      <span class="position-asset">
        <b><button class="position-link" type="button" data-open-positions="${portfolio.id}" data-position-ticker="${esc(position.ticker)}">${esc(position.ticker)}</button><i class="asset-type-pill">${assetType}</i></b>
        <small>${number(position.quantity)} unidades · coste medio ${money(position.average_cost)}</small>
        <span class="position-row-actions">
          <button class="position-history-link" type="button" data-open-positions="${portfolio.id}" data-position-ticker="${esc(position.ticker)}">Ver compras ↗</button>
          <button class="position-delete-link" type="button" data-delete-position="${portfolio.id}" data-position-ticker="${esc(position.ticker)}">Eliminar</button>
        </span>
      </span>
      <span class="position-current">${money(position.price)}</span>
      <b class="position-market-value">${money(position.market_value)}</b>
      <span class="${changeClass}">${change === null ? "—" : `${change >= 0 ? "+" : ""}${number(change, 2)}%`}</span>
    </div>`;
  }).join("") : `<div class="empty-state">Aún no hay posiciones en esta cartera.</div>`;
  await loadHistory();
}

function renderPositions(focusTicker = "") {
  const portfolio = overviewData.portfolios.find((item) => item.id === selectedPortfolioId);
  if (!portfolio) {
    showPage("overview");
    showToast("Selecciona una cartera para consultar sus posiciones.", true);
    return;
  }
  $("#positions-portfolio-title").textContent = portfolio.name;
  $("#positions-strategy").textContent = `Estrategia · ${portfolio.strategy}`;
  $("#positions-count").textContent = `${portfolio.positions.length} posiciones abiertas · despliega cada activo para ver sus compras.`;
  $("#positions-empty").classList.toggle("hidden", portfolio.positions.length > 0);
  $("#positions-list").classList.toggle("hidden", portfolio.positions.length === 0);
  $("#positions-list").innerHTML = portfolio.positions.map((position) => {
    const assetType = assetTypeNames[position.asset_type] || "Acción";
    const purchases = transactions
      .filter((item) => item.portfolio_id === portfolio.id && item.ticker === position.ticker && item.side === "BUY")
      .sort((a, b) => b.traded_at.localeCompare(a.traded_at) || b.id - a.id);
    const purchaseRows = purchases.map((item) => `
      <tr><td>${formatDate(item.traded_at)}</td><td>${number(item.quantity)}</td><td>${money(item.price)}</td><td>${money(item.total)}</td></tr>
    `).join("");
    return `<details class="position-history-card" ${position.ticker === focusTicker ? "open" : ""}>
      <summary class="position-history-summary">
        <span class="position-history-asset"><b>${esc(position.ticker)} <i class="asset-type-pill">${assetType}</i></b><small>${number(position.quantity)} unidades actuales · coste medio ${money(position.average_cost)}</small></span>
        <span class="position-history-metric"><small>PRECIO ACTUAL</small><b>${money(position.price)}</b></span>
        <span class="position-history-metric"><small>VALOR ACTUAL</small><b>${money(position.market_value)}</b></span>
        <span class="position-history-toggle">${purchases.length} ${purchases.length === 1 ? "compra" : "compras"} <i>⌄</i></span>
      </summary>
      <div class="position-purchases">
        <div class="position-purchases-heading"><b>Compras registradas</b><span>${purchases.length}</span><button class="position-delete-link" type="button" data-delete-position="${portfolio.id}" data-position-ticker="${esc(position.ticker)}">Eliminar posición</button></div>
        ${purchases.length ? `<div class="table-scroll"><table><thead><tr><th>FECHA</th><th>UNIDADES</th><th>PRECIO POR UNIDAD</th><th>TOTAL</th></tr></thead><tbody>${purchaseRows}</tbody></table></div>` : `<div class="position-purchases-empty">No hay compras registradas para este activo.</div>`}
      </div>
    </details>`;
  }).join("");
}

async function loadHistory() {
  if (!selectedPortfolioId) return;
  try {
    const history = await api(`/api/portfolios/${selectedPortfolioId}/history?days=${$("#history-days").value}`);
    const points = history.points || [];
    const warnings = [];
    if (history.stale_tickers?.length) {
      warnings.push(`Usando históricos guardados que pueden estar desactualizados: ${history.stale_tickers.join(", ")}.`);
    }
    if (history.unavailable_tickers?.length) {
      warnings.push(`No hay históricos disponibles para: ${history.unavailable_tickers.join(", ")}.`);
    }
    $("#history-warning").textContent = warnings.join(" ");
    $("#history-warning").classList.toggle("hidden", warnings.length === 0);
    if (historyChart) historyChart.destroy();
    historyChart = null;
    $("#history-chart").parentElement.classList.toggle("hidden", points.length === 0);
    $("#history-empty").classList.toggle("hidden", points.length > 0);
    if (points.length === 0) {
      $("#history-empty").textContent = history.unavailable_tickers?.length
        ? "No hay datos históricos disponibles para dibujar la evolución."
        : "Todavía no hay datos históricos suficientes para esta cartera.";
      return;
    }
    if (typeof Chart === "undefined") return;
    historyChart = new Chart($("#history-chart"), {
      type: "line",
      data: {
        labels: points.map((point) => new Date(`${point.date}T12:00:00`).toLocaleDateString("es-ES", { day: "numeric", month: "short" })),
        datasets: [{ data: points.map((point) => point.value), borderColor: "#83ae51", backgroundColor: "#a9d77f25", fill: true, tension: .33, pointRadius: 0, borderWidth: 2 }],
      },
      options: {
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (context) => money(context.raw) } } },
        scales: {
          x: { grid: { display: false }, ticks: { maxTicksLimit: 6, color: "#909991", font: { size: 9 } }, border: { display: false } },
          y: { grid: { color: "#eff2ee" }, ticks: { maxTicksLimit: 5, color: "#909991", font: { size: 9 }, callback: (value) => money(value) }, border: { display: false } },
        },
      },
    });
  } catch (error) {
    if (historyChart) historyChart.destroy();
    historyChart = null;
    $("#history-chart").parentElement.classList.add("hidden");
    $("#history-warning").classList.add("hidden");
    $("#history-empty").textContent = "No se pudo cargar la evolución histórica.";
    $("#history-empty").classList.remove("hidden");
    showToast(error.message, true);
  }
}

function populatePortfolioFilters() {
  const options = overviewData.portfolios.map((portfolio) => `<option value="${portfolio.id}">${esc(portfolio.name)}</option>`).join("");
  ["#filter-portfolio", "#dividend-filter-portfolio"].forEach((selector) => {
    const element = $(selector);
    const prior = element.value;
    element.innerHTML = `<option value="">Todas las carteras</option>${options}`;
    if ([...element.options].some((option) => option.value === prior)) element.value = prior;
  });
}

function renderTransactions() {
  const ticker = $("#filter-ticker").value.trim().toUpperCase();
  const portfolio = $("#filter-portfolio").value;
  const side = $("#filter-side").value;
  const rows = transactions.filter((item) =>
    item.ticker.includes(ticker) && (!portfolio || String(item.portfolio_id) === portfolio) && (!side || item.side === side)
  );
  $("#transaction-count").textContent = `${rows.length} ${rows.length === 1 ? "movimiento" : "movimientos"}`;
  $("#transactions-empty").classList.toggle("hidden", rows.length > 0);
  $("#transactions-body").innerHTML = rows.map((item) => `
    <tr><td>${esc(item.ticker)}</td><td>${esc(item.portfolio)}</td><td><span class="table-tag ${item.side === "SELL" ? "sell" : ""}">${item.side === "BUY" ? "Compra" : "Venta"}</span></td><td>${number(item.quantity)}</td><td>${money(item.price)}</td><td>${money(item.total)}</td><td>${formatDate(item.traded_at)}</td></tr>
  `).join("");
  renderTransactionTimeline(filterTimelineRange(rows), rows.length > 0);
}

function localDateValue(value) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function timelineDateRange(months) {
  const end = new Date();
  end.setHours(0, 0, 0, 0);
  const start = new Date(end);
  const day = start.getDate();
  start.setDate(1);
  start.setMonth(start.getMonth() - months);
  const lastDay = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  start.setDate(Math.min(day, lastDay));
  return { from: localDateValue(start), to: localDateValue(end) };
}

function initializeTimelineDates() {
  const { from, to } = timelineDateRange(1);
  $("#timeline-from").value = from;
  $("#timeline-to").value = to;
}

function filterTimelineRange(rows) {
  const range = $("#timeline-range").value;
  const error = $("#timeline-range-error");
  let from;
  let to;
  if (range === "all") {
    error.classList.add("hidden");
    return rows;
  }
  if (range === "custom") {
    from = $("#timeline-from").value;
    to = $("#timeline-to").value;
    if (!from || !to || from > to) {
      error.textContent = "Selecciona un intervalo válido: la fecha inicial debe ser anterior a la fecha final.";
      error.classList.remove("hidden");
      return [];
    }
  } else {
    ({ from, to } = timelineDateRange(Number(range)));
  }
  error.classList.add("hidden");
  return rows.filter((item) => item.traded_at >= from && item.traded_at <= to);
}

function showTimelineTooltip(items, trigger) {
  const tooltip = $("#timeline-tooltip");
  const date = formatDate(items[0].traded_at);
  tooltip.innerHTML = `
    <div class="timeline-tooltip-heading"><b>${date}</b><span>${items.length} ${items.length === 1 ? "operación" : "operaciones"}</span></div>
    <div class="timeline-tooltip-operations">${items.map((item) => `
      <div class="timeline-tooltip-operation">
        <div class="timeline-tooltip-operation-heading"><b>${esc(item.ticker)}</b><span class="table-tag ${item.side === "SELL" ? "sell" : ""}">${item.side === "BUY" ? "Compra" : "Venta"}</span></div>
        <div class="timeline-tooltip-grid">
          <div class="timeline-detail-item"><small>CARTERA</small><strong>${esc(item.portfolio)}</strong></div>
          <div class="timeline-detail-item"><small>UNIDADES</small><strong>${number(item.quantity)}</strong></div>
          <div class="timeline-detail-item"><small>PRECIO</small><strong>${money(item.price)}</strong></div>
          <div class="timeline-detail-item timeline-tooltip-total"><small>TOTAL</small><strong>${money(item.total)}</strong></div>
        </div>
      </div>
    `).join("")}</div>
  `;
  tooltip.classList.remove("hidden");
  const triggerBounds = trigger.getBoundingClientRect();
  const tooltipBounds = tooltip.getBoundingClientRect();
  const margin = 12;
  const left = Math.max(
    margin,
    Math.min(
      triggerBounds.left + triggerBounds.width / 2 - tooltipBounds.width / 2,
      window.innerWidth - tooltipBounds.width - margin
    )
  );
  const above = triggerBounds.top - tooltipBounds.height - margin;
  const top = above >= margin
    ? above
    : Math.min(triggerBounds.bottom + margin, window.innerHeight - tooltipBounds.height - margin);
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${Math.max(margin, top)}px`;
}

function hideTimelineTooltip() {
  $("#timeline-tooltip").classList.add("hidden");
}

function renderTransactionTimeline(rows, hasMovements) {
  const timeline = $("#transaction-timeline");
  hideTimelineTooltip();
  timelineTransactionsByDate = new Map();
  const ordered = [...rows].sort((a, b) =>
    a.traded_at.localeCompare(b.traded_at) || a.id - b.id
  );
  if (!ordered.length) {
    const canShowAll = hasMovements
      && $("#timeline-range").value !== "all"
      && $("#timeline-range-error").classList.contains("hidden");
    timeline.innerHTML = canShowAll
      ? `<div class="timeline-empty"><span>No hay movimientos dentro de este intervalo.</span><button type="button" class="timeline-show-all" data-show-all-timeline>Ver todo el historial</button></div>`
      : `<div class="timeline-empty">No hay movimientos dentro de este intervalo.</div>`;
    return;
  }
  ordered.forEach((item) => {
    const sameDay = timelineTransactionsByDate.get(item.traded_at) || [];
    sameDay.push(item);
    timelineTransactionsByDate.set(item.traded_at, sameDay);
  });
  const days = [...timelineTransactionsByDate];
  timeline.innerHTML = `
    <div class="timeline-track${days.length === 1 ? " single" : ""}">
      ${days.map(([day, items]) => {
        const date = formatDate(day);
        const side = items.every((item) => item.side === "SELL")
          ? "SELL"
          : items.every((item) => item.side === "BUY") ? "BUY" : "MIXED";
        const label = items.length === 1
          ? `${items[0].ticker} · ${items[0].side === "BUY" ? "Compra" : "Venta"}`
          : `${items.length} operaciones`;
        return `<button type="button" class="timeline-event" data-side="${side}" data-timeline-date="${day}" aria-label="${esc(`${date}: ${items.length} ${items.length === 1 ? "operación" : "operaciones"}`)}">
          <span class="timeline-point" aria-hidden="true"></span>
          <span class="timeline-date">${date}</span>
          <span class="timeline-label">${esc(label)}</span>
        </button>`;
      }).join("")}
    </div>
  `;
}

function renderDividends() {
  const ticker = $("#dividend-filter-ticker").value.trim().toUpperCase();
  const portfolio = $("#dividend-filter-portfolio").value;
  const rows = dividends.filter((item) => item.ticker.includes(ticker) && (!portfolio || String(item.portfolio_id) === portfolio));
  filteredDividendRows = rows;
  const total = dividends.reduce((sum, item) => sum + item.amount, 0);
  $("#dividend-total").textContent = money(total);
  $("#dividend-count").textContent = dividends.length;
  $("#dividends-empty").classList.toggle("hidden", rows.length > 0);
  $("#dividends-empty").textContent = dividends.length
    ? "No hay dividendos que coincidan con los filtros seleccionados."
    : "Todavía no has añadido dividendos.";
  $("#dividends-body").innerHTML = rows.map((item) => `
    <tr><td>${esc(item.ticker)}</td><td>${esc(item.portfolio)}</td><td>${money(item.amount)}</td><td>${formatDate(item.paid_at)}</td><td>${esc(item.notes || "—")}</td></tr>
  `).join("");
  dividendEventsByDate = new Map();
  rows.forEach((item) => {
    const date = item.paid_at.slice(0, 10);
    if (!dividendEventsByDate.has(date)) dividendEventsByDate.set(date, []);
    dividendEventsByDate.get(date).push(item);
  });
  const latestDate = [...dividendEventsByDate.keys()].sort().at(-1);
  if (latestDate) {
    dividendCalendarMonth = latestDate.slice(0, 7);
    selectedDividendDate = latestDate;
  } else if (!dividendCalendarMonth) {
    const today = new Date();
    dividendCalendarMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
    selectedDividendDate = null;
  } else {
    selectedDividendDate = null;
  }
  renderDividendTimeline();
  renderDividendCalendar();
  renderDividendDayDetails(selectedDividendDate);
  renderDividendCharts(rows);
}

function renderDividendTimeline() {
  const days = [...dividendEventsByDate.keys()].sort();
  $("#dividend-timeline").innerHTML = days.length
    ? `<div class="timeline-track ${days.length === 1 ? "single" : ""}">${days.map((day) => {
      const items = dividendEventsByDate.get(day);
      const total = items.reduce((sum, item) => sum + item.amount, 0);
      const tickers = [...new Set(items.map((item) => item.ticker))].join(", ");
      const label = items.length === 1 ? `${tickers} · ${money(total)}` : `${items.length} pagos · ${money(total)}`;
      return `<button type="button" class="timeline-event dividend-timeline-event${day === selectedDividendDate ? " is-active" : ""}" data-side="DIVIDEND" data-dividend-date="${esc(day)}" aria-label="${esc(formatDate(day))}: ${esc(label)}"><span class="timeline-point"></span><span class="timeline-date">${esc(formatDate(day))}</span><span class="timeline-label">${esc(label)}</span></button>`;
    }).join("")}</div>`
    : '<div class="dividend-timeline-empty">No hay dividendos para los filtros seleccionados.</div>';
}

function renderDividendCalendar() {
  const [year, month] = dividendCalendarMonth.split("-").map(Number);
  const monthDate = new Date(year, month - 1, 1);
  $("#dividend-calendar-month").textContent = monthDate.toLocaleDateString("es-ES", { month: "long", year: "numeric" });

  const datesInMonth = [...dividendEventsByDate.keys()].filter((day) => day.startsWith(dividendCalendarMonth)).sort();
  if (!selectedDividendDate || !dividendEventsByDate.has(selectedDividendDate) || !selectedDividendDate.startsWith(dividendCalendarMonth)) {
    selectedDividendDate = datesInMonth.length ? datesInMonth[datesInMonth.length - 1] : null;
  }

  const firstDayOffset = (monthDate.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month, 0).getDate();
  const cellCount = Math.ceil((firstDayOffset + daysInMonth) / 7) * 7;
  const cells = [];
  for (let index = 0; index < cellCount; index += 1) {
    const dayNumber = index - firstDayOffset + 1;
    if (dayNumber < 1 || dayNumber > daysInMonth) {
      cells.push('<div class="dividend-calendar-day is-outside" aria-hidden="true"></div>');
      continue;
    }

    const day = `${dividendCalendarMonth}-${String(dayNumber).padStart(2, "0")}`;
    const items = dividendEventsByDate.get(day);
    const dayNumberMarkup = `<span class="dividend-calendar-number">${dayNumber}</span>`;
    if (!items) {
      cells.push(`<div class="dividend-calendar-day" role="gridcell">${dayNumberMarkup}</div>`);
      continue;
    }
    const total = items.reduce((sum, item) => sum + item.amount, 0);
    const countLabel = items.length === 1 ? "1 pago" : `${items.length} pagos`;
    cells.push(`<button type="button" class="dividend-calendar-day has-dividend${day === selectedDividendDate ? " is-selected" : ""}" role="gridcell" aria-pressed="${day === selectedDividendDate}" aria-label="${esc(formatDate(day))}: ${esc(money(total))}, ${countLabel}" data-dividend-date="${esc(day)}">${dayNumberMarkup}<span class="dividend-calendar-total">${esc(money(total))}</span><span class="dividend-calendar-count">${countLabel}</span></button>`);
  }
  $("#dividend-calendar-grid").innerHTML = cells.join("");
}

function renderDividendDayDetails(day) {
  const panel = $("#dividend-day-details");
  const items = day ? dividendEventsByDate.get(day) || [] : [];
  if (!items.length) {
    panel.innerHTML = "";
    panel.classList.add("hidden");
    return;
  }

  const total = items.reduce((sum, item) => sum + item.amount, 0);
  panel.classList.remove("hidden");
  panel.innerHTML = `<div class="dividend-day-details-heading"><strong>${esc(formatDate(day))}</strong><b>${money(total)}</b></div><ul>${items.map((item) => `<li><span><b>${esc(item.ticker)}</b><small>${esc(item.portfolio)}${item.notes ? ` · ${esc(item.notes)}` : ""}</small></span><strong>${money(item.amount)}</strong></li>`).join("")}</ul>`;
}

function moveDividendCalendarMonth(offset) {
  const [year, month] = dividendCalendarMonth.split("-").map(Number);
  const nextMonth = new Date(year, month - 1 + offset, 1);
  dividendCalendarMonth = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, "0")}`;
  renderDividendCalendar();
  renderDividendDayDetails(selectedDividendDate);
  renderDividendTimeline();
}

function renderDividendCharts(rows) {
  if (dividendTickerChart) dividendTickerChart.destroy();
  if (dividendCumulativeChart) dividendCumulativeChart.destroy();
  dividendTickerChart = null;
  dividendCumulativeChart = null;

  const empty = rows.length === 0;
  $("#dividend-ticker-chart").classList.toggle("hidden", empty);
  $("#dividend-cumulative-chart").classList.toggle("hidden", empty);
  $("#dividend-ticker-empty").classList.toggle("hidden", !empty);
  $("#dividend-cumulative-empty").classList.toggle("hidden", !empty);
  if (empty || typeof Chart === "undefined") return;

  const tickerTotals = new Map();
  const monthlyTotals = new Map();
  rows.forEach((item) => {
    tickerTotals.set(item.ticker, (tickerTotals.get(item.ticker) || 0) + item.amount);
    const month = item.paid_at.slice(0, 7);
    monthlyTotals.set(month, (monthlyTotals.get(month) || 0) + item.amount);
  });

  const tickerRows = [...tickerTotals].sort((a, b) => b[1] - a[1]);
  const monthlyRows = [...monthlyTotals].sort(([a], [b]) => a.localeCompare(b));
  let runningTotal = 0;
  const cumulativeValues = monthlyRows.map(([, amount]) => (runningTotal += amount));
  const monthLabels = monthlyRows.map(([month]) =>
    new Date(`${month}-01T12:00:00`).toLocaleDateString("es-ES", { month: "short", year: "2-digit" })
  );

  dividendTickerChart = new Chart($("#dividend-ticker-chart"), {
    type: "bar",
    data: {
      labels: tickerRows.map(([symbol]) => symbol),
      datasets: [{
        data: tickerRows.map(([, amount]) => amount),
        backgroundColor: tickerRows.map((_, index) => palette[index % palette.length]),
        borderRadius: 5,
        maxBarThickness: 25,
      }],
    },
    options: {
      indexAxis: "y",
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (context) => money(context.raw) } },
      },
      scales: {
        x: {
          beginAtZero: true,
          grid: { color: "#eff2ee" },
          ticks: {
            color: "#909991",
            font: { size: 9 },
            callback: (value) => new Intl.NumberFormat("es-ES", { notation: "compact", maximumFractionDigits: 1 }).format(value),
          },
          border: { display: false },
        },
        y: { grid: { display: false }, ticks: { color: "#68746d", font: { size: 10 } }, border: { display: false } },
      },
    },
  });

  dividendCumulativeChart = new Chart($("#dividend-cumulative-chart"), {
    type: "line",
    data: {
      labels: monthLabels,
      datasets: [{
        data: cumulativeValues,
        borderColor: "#83ae51",
        backgroundColor: "#a9d77f25",
        fill: true,
        tension: .3,
        pointRadius: 3,
        pointHoverRadius: 5,
        borderWidth: 2,
      }],
    },
    options: {
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (context) => money(context.raw) } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: "#909991", font: { size: 9 } }, border: { display: false } },
        y: {
          beginAtZero: true,
          grid: { color: "#eff2ee" },
          ticks: {
            color: "#909991",
            font: { size: 9 },
            callback: (value) => new Intl.NumberFormat("es-ES", { notation: "compact", maximumFractionDigits: 1 }).format(value),
          },
          border: { display: false },
        },
      },
    },
  });
}

function formatDate(value) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" });
}

function dividendTickerOptions(portfolioId) {
  const portfolio = overviewData.portfolios.find((item) => item.id === Number(portfolioId));
  return (portfolio?.positions || [])
    .map((position) => `<option value="${esc(position.ticker)}">${esc(position.ticker)}</option>`)
    .join("");
}

function showPage(name) {
  $$(".page-section").forEach((section) => section.classList.toggle("hidden", section.id !== `page-${name}`));
  $$(".side-link").forEach((button) => button.classList.toggle(
    "active",
    button.dataset.page === name || (name === "positions" && button.dataset.page === "overview")
  ));
  $("#page-title").textContent = { overview: "Resumen", transactions: "Movimientos", dividends: "Dividendos", positions: "Posiciones" }[name];
}

function openDataForm(kind) {
  if (kind !== "portfolio" && overviewData.portfolios.length === 0) {
    showToast("Crea primero una cartera para registrar tus datos.", true);
    openDataForm("portfolio");
    return;
  }
  const dividendPortfolios = overviewData.portfolios.filter((portfolio) => portfolio.positions.length > 0);
  if (kind === "dividend" && dividendPortfolios.length === 0) {
    showToast("Registra primero una compra para poder añadir dividendos.", true);
    return;
  }
  const selectedDividendPortfolio = dividendPortfolios.find((portfolio) => portfolio.id === selectedPortfolioId)
    || dividendPortfolios[0];
  const formPortfolios = kind === "dividend" ? dividendPortfolios : overviewData.portfolios;
  const portfolioOptions = formPortfolios.map((portfolio) => `
    <option value="${portfolio.id}" ${kind === "dividend" && portfolio.id === selectedDividendPortfolio.id ? "selected" : ""}>${esc(portfolio.name)}</option>
  `).join("");
  const today = new Date().toISOString().slice(0, 10);
  const form = $("#data-form");
  if (kind === "portfolio") {
    $("#form-title").textContent = "Nueva cartera";
    $("#form-description").textContent = "Organiza tus inversiones según tus objetivos.";
    form.innerHTML = `
      <label class="full-width">Nombre de la cartera<input name="name" required maxlength="80" placeholder="Ej. Mi cartera a largo plazo"></label>
      <label class="full-width">Estrategia<select name="strategy" required><option>Largo plazo</option><option>Dividendos</option><option>Fondos de acumulación</option><option>Indexada</option><option>Trading</option><option>Otra</option></select></label>
      <button class="button button-accent button-full" type="submit">Crear cartera <span>↗</span></button>`;
  } else if (kind === "transaction") {
    $("#form-title").textContent = "Añadir movimiento";
    $("#form-description").textContent = "Registra una compra o venta para actualizar tus posiciones.";
    form.innerHTML = `
      <label>Tipo de operación<select name="side"><option value="BUY">Compra</option><option value="SELL">Venta</option></select></label>
      <label>Cartera<select name="portfolio_id" required>${portfolioOptions}</select></label>
      <label>Ticker<input name="ticker" required maxlength="20" placeholder="Ej. AAPL"></label>
      <label>Tipo de activo<select name="asset_type" required><option value="accion">Acción</option><option value="etf">ETF</option><option value="fondo">Fondo</option><option value="alternativo">Alternativo</option></select></label>
      <label>Unidades<input name="quantity" required type="number" min="0.00000001" step="any" placeholder="10"></label>
      <label>Precio por unidad (€)<input name="price" required type="number" min="0.00000001" step="any" placeholder="185,50"></label>
      <label>Fecha<input name="traded_at" required type="date" value="${today}"></label>
      <button class="button button-accent button-full" type="submit">Guardar movimiento <span>↗</span></button>`;
  } else {
    $("#form-title").textContent = "Añadir dividendo";
    $("#form-description").textContent = "Guarda un ingreso por dividendos en tu historial.";
    form.innerHTML = `
      <label>Cartera<select name="portfolio_id" required>${portfolioOptions}</select></label>
      <label>Ticker<select name="ticker" required>${dividendTickerOptions(selectedDividendPortfolio.id)}</select></label>
      <label>Importe recibido (€)<input name="amount" required type="number" min="0.00000001" step="any" placeholder="24,50"></label>
      <label>Fecha de cobro<input name="paid_at" required type="date" value="${today}"></label>
      <label class="full-width">Notas (opcional)<input name="notes" maxlength="250" placeholder="Ej. Dividendo trimestral"></label>
      <button class="button button-accent button-full" type="submit">Guardar dividendo <span>↗</span></button>`;
  }
  form.dataset.kind = kind;
  if (kind === "transaction") {
    const tickerInput = form.querySelector('[name="ticker"]');
    const assetTypeSelect = form.querySelector('[name="asset_type"]');
    tickerInput.addEventListener("input", () => {
      assetTypeSelect.value = assetCategories[tickerInput.value.trim().toUpperCase()] || "accion";
    });
  }
  if (kind === "dividend") {
    form.querySelector('[name="portfolio_id"]').addEventListener("change", (event) => {
      form.querySelector('[name="ticker"]').innerHTML = dividendTickerOptions(event.target.value);
    });
  }
  $("#form-modal").classList.remove("hidden");
  form.querySelector("input, select").focus();
}

$("#auth-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const button = $("#auth-submit");
  button.disabled = true;
  try {
    const route = authMode === "signup" ? "/api/auth/signup" : "/api/auth/login";
    const result = await api(route, { method: "POST", body: JSON.stringify({ email: form.get("email"), password: form.get("password") }) });
    await enterApp(result.email);
    showToast(authMode === "signup" ? "Tu espacio está listo. ¡Bienvenido!" : "Sesión iniciada correctamente.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$("#data-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  const kind = form.dataset.kind;
  const endpoint = kind === "portfolio" ? "/api/portfolios" : kind === "transaction" ? "/api/transactions" : "/api/dividends";
  try {
    await api(endpoint, { method: "POST", body: JSON.stringify(values) });
    closeModals();
    await loadWorkspace();
    showToast(kind === "portfolio" ? "Cartera creada correctamente." : kind === "transaction" ? "Movimiento guardado." : "Dividendo guardado.");
  } catch (error) {
    showToast(error.message, true);
  }
});

$$("[data-auth]").forEach((button) => button.addEventListener("click", () => openAuth(button.dataset.auth)));
$$("[data-close]").forEach((button) => button.addEventListener("click", closeModals));
$("#auth-switch").addEventListener("click", () => setAuthMode(authMode === "signup" ? "login" : "signup"));
$("#auth-modal").addEventListener("click", (event) => { if (event.target === event.currentTarget) closeModals(); });
$("#form-modal").addEventListener("click", (event) => { if (event.target === event.currentTarget) closeModals(); });
$$(".side-link").forEach((button) => button.addEventListener("click", () => showPage(button.dataset.page)));
$("#logout").addEventListener("click", async () => {
  try { await api("/api/auth/logout", { method: "POST" }); } catch (error) { showToast(error.message, true); return; }
  $("#app-shell").classList.add("hidden");
  $("#landing").classList.remove("hidden");
  closeModals();
});
$("#add-portfolio").addEventListener("click", () => openDataForm("portfolio"));
$("#add-portfolio-short").addEventListener("click", () => openDataForm("portfolio"));
$("#empty-create-portfolio").addEventListener("click", () => openDataForm("portfolio"));
$("#delete-portfolio").addEventListener("click", async () => {
  const portfolio = overviewData.portfolios.find((item) => item.id === selectedPortfolioId);
  if (!portfolio) return;
  const confirmed = window.confirm(
    `¿Eliminar la cartera "${portfolio.name}"? También se borrarán permanentemente sus movimientos y dividendos.`
  );
  if (!confirmed) return;
  try {
    await api(`/api/portfolios/${portfolio.id}`, { method: "DELETE" });
    selectedPortfolioId = null;
    $("#selected-portfolio").classList.add("hidden");
    await loadWorkspace();
    showToast("Cartera eliminada junto con sus movimientos y dividendos.");
  } catch (error) {
    showToast(error.message, true);
  }
});

async function deletePosition(portfolioId, ticker) {
  const portfolio = overviewData.portfolios.find((item) => item.id === portfolioId);
  if (!portfolio) return;
  const confirmed = window.confirm(
    `¿Eliminar la posición de ${ticker} en "${portfolio.name}"? Se borrarán permanentemente todas sus compras, ventas y dividendos de esta cartera.`
  );
  if (!confirmed) return;
  try {
    await api(`/api/portfolios/${portfolioId}/positions/${encodeURIComponent(ticker)}`, { method: "DELETE" });
    await loadWorkspace();
    if (!$("#page-positions").classList.contains("hidden")) renderPositions();
    showToast(`Posición ${ticker} eliminada junto con su historial.`);
  } catch (error) {
    showToast(error.message, true);
  }
}

$("#new-transaction").addEventListener("click", () => openDataForm("transaction"));
$("#new-transaction-page").addEventListener("click", () => openDataForm("transaction"));
$("#new-dividend").addEventListener("click", () => openDataForm("dividend"));
$("#positions-back").addEventListener("click", () => {
  showPage("overview");
  if (selectedPortfolioId) openPortfolio(selectedPortfolioId);
});
$("#composition-type").addEventListener("change", renderComposition);
$("#history-days").addEventListener("change", loadHistory);
initializeTimelineDates();
$("#timeline-range").addEventListener("change", () => {
  $("#timeline-custom-range").classList.toggle("hidden", $("#timeline-range").value !== "custom");
  renderTransactions();
});
$("#timeline-from").addEventListener("change", renderTransactions);
$("#timeline-to").addEventListener("change", renderTransactions);
const transactionTimeline = $("#transaction-timeline");
function revealTimelineTransaction(event) {
  const button = event.target.closest("[data-timeline-date]");
  if (!button || !transactionTimeline.contains(button)) return;
  const items = timelineTransactionsByDate.get(button.dataset.timelineDate);
  if (items) showTimelineTooltip(items, button);
}
transactionTimeline.addEventListener("pointerover", (event) => {
  const button = event.target.closest("[data-timeline-date]");
  if (button && !button.contains(event.relatedTarget)) revealTimelineTransaction(event);
});
transactionTimeline.addEventListener("click", (event) => {
  if (!event.target.closest("[data-show-all-timeline]")) return;
  $("#timeline-range").value = "all";
  $("#timeline-custom-range").classList.add("hidden");
  renderTransactions();
});
transactionTimeline.addEventListener("pointerout", (event) => {
  const button = event.target.closest("[data-timeline-date]");
  if (button && !button.contains(event.relatedTarget)) hideTimelineTooltip();
});
transactionTimeline.addEventListener("focusin", revealTimelineTransaction);
transactionTimeline.addEventListener("focusout", (event) => {
  if (!transactionTimeline.contains(event.relatedTarget)) hideTimelineTooltip();
});
window.addEventListener("scroll", hideTimelineTooltip, true);
window.addEventListener("resize", hideTimelineTooltip);
$("#filter-ticker").addEventListener("input", renderTransactions);
$("#filter-portfolio").addEventListener("change", renderTransactions);
$("#filter-side").addEventListener("change", renderTransactions);
$("#dividend-filter-ticker").addEventListener("input", renderDividends);
$("#dividend-filter-portfolio").addEventListener("change", renderDividends);
$("#dividend-calendar-prev").addEventListener("click", () => moveDividendCalendarMonth(-1));
$("#dividend-calendar-next").addEventListener("click", () => moveDividendCalendarMonth(1));
$("#dividend-timeline").addEventListener("click", (event) => {
  const button = event.target.closest("[data-dividend-date]");
  if (!button) return;
  selectedDividendDate = button.dataset.dividendDate;
  dividendCalendarMonth = selectedDividendDate.slice(0, 7);
  renderDividendTimeline();
  renderDividendCalendar();
  renderDividendDayDetails(selectedDividendDate);
});
$("#dividend-calendar-grid").addEventListener("click", (event) => {
  const button = event.target.closest("[data-dividend-date]");
  if (!button) return;
  selectedDividendDate = button.dataset.dividendDate;
  renderDividendCalendar();
  renderDividendTimeline();
  renderDividendDayDetails(selectedDividendDate);
});
document.addEventListener("click", (event) => {
  const deletePositionButton = event.target.closest("[data-delete-position]");
  if (deletePositionButton) {
    deletePosition(
      Number(deletePositionButton.dataset.deletePosition),
      deletePositionButton.dataset.positionTicker
    );
    return;
  }
  const sidebarPortfolio = event.target.closest("[data-select-portfolio]");
  if (sidebarPortfolio) {
    const portfolioId = Number(sidebarPortfolio.dataset.selectPortfolio);
    if (expandedPortfolioId === portfolioId) {
      expandedPortfolioId = null;
      renderSidebarPortfolios();
      showPage("overview");
      return;
    }
    showPage("overview");
    openPortfolio(portfolioId);
    return;
  }
  const positionsLink = event.target.closest("[data-open-positions]");
  if (positionsLink) {
    selectedPortfolioId = Number(positionsLink.dataset.openPositions);
    expandedPortfolioId = selectedPortfolioId;
    renderSidebarPortfolios();
    showPage("positions");
    renderPositions(positionsLink.dataset.positionTicker || "");
    return;
  }
  const portfolio = event.target.closest("[data-open-portfolio]");
  if (portfolio) {
    showPage("overview");
    openPortfolio(portfolio.dataset.openPortfolio);
  }
});
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeModals(); });

api("/api/auth/me")
  .then((user) => enterApp(user.email))
  .catch(() => {
    $("#landing").classList.remove("hidden");
    $("#app-shell").classList.add("hidden");
  });

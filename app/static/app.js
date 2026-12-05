const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const uiIcon = (name, size = 18, className = "") =>
  `<svg class="ui-icon${className ? ` ${className}` : ""}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-${name}"></use></svg>`;
const palette = ["#9dc966", "#8075bf", "#e7ae6a", "#69a9a0", "#d27d6b", "#86a5d6", "#b4a1bf", "#d3ca70"];
const assetTypeNames = { accion: "Acción", etf: "ETF", fondo: "Fondo", alternativo: "Alternativo" };
const banks = ["ING", "MyInvestor", "DEGIRO", "Interactive Brokers", "BBVA", "Kutxabank", "Trade Republic", "Cobas", "Revolut", "Indexa Capital"];
const themeStorageKey = "nummus-theme";
let authMode = "signup";
let currentUser = "";
let overviewData = { portfolios: [], assets: [], asset_types: [], asset_catalog: [], strategies: [], total_value: 0 };
let transactions = [];
let dividends = [];
let assetNames = {};
let assetNamesLoaded = false;
let assetNameRequestId = 0;
let assetCategories = {};
let timelineTransactionsByDate = new Map();
let transactionEventsByDate = new Map();
let transactionCalendarMonth = null;
let selectedTransactionDate = null;
let transactionTimelinePage = 0;
let transactionTimelineFilterKey = null;
let dividendEventsByDate = new Map();
let filteredDividendRows = [];
let dividendCalendarMonth = null;
let selectedDividendDate = null;
let dividendTimelinePage = 0;
let dividendTimelineFilterKey = null;
let assetTypeChart;
let tickerCompositionChart;
let portfolioTypeChart;
let historyChart;
let globalHistoryChart;
let dividendTickerChart;
let dividendCumulativeChart;
let selectedPortfolioId = null;
let expandedPortfolioId = null;
let currentPage = "overview";
let compositionMode = "value";
let workspaceLoadingCount = 0;
let portfolioHistoryPromise = Promise.resolve();
let globalHistoryPromise = Promise.resolve();
let globalHistoryRequestId = 0;
let portfolioHistoryRequestId = 0;
let toastTimer;
let confirmationResolver = null;
let confirmationTrigger = null;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function assetNameMarkup(ticker) {
  const name = assetNames[ticker];
  if (name) return `<small class="asset-company-name">${esc(name)}</small>`;
  return assetNamesLoaded
    ? '<small class="asset-company-name asset-name-unavailable">Nombre no disponible en Yahoo Finance</small>'
    : "";
}

function assetLabelMarkup(ticker) {
  return `<span class="asset-label"><b>${esc(ticker)}</b>${assetNameMarkup(ticker)}</span>`;
}

function money(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(Number(value));
}

function axisMoney(value) {
  const amount = Number(value);
  const absoluteAmount = Math.abs(amount);
  const formatter = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });
  if (absoluteAmount >= 1_000_000) return `${formatter.format(amount / 1_000_000)} M €`;
  if (absoluteAmount >= 1_000) return `${formatter.format(amount / 1_000)} mil €`;
  return money(amount);
}

function number(value, digits = 4) {
  return new Intl.NumberFormat("es-ES", { maximumFractionDigits: digits }).format(Number(value) || 0);
}

function signedPercent(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return `${Number(value) >= 0 ? "+" : ""}${number(value, 2)}%`;
}

function signedMoney(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  const amount = money(Math.abs(Number(value)));
  return Number(value) > 0 ? `+${amount}` : Number(value) < 0 ? `-${amount}` : amount;
}

function trendClass(value) {
  return value === null || value === undefined ? "" : Number(value) > 0 ? "change-up" : Number(value) < 0 ? "change-down" : "";
}

function percentageText(value, total) {
  if (!total) return "0%";
  return `${new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 }).format(value / total * 100)}%`;
}

function getThemePreference() {
  const preference = localStorage.getItem(themeStorageKey);
  return ["light", "dark", "system"].includes(preference) ? preference : "light";
}

function isDarkThemePreference(preference) {
  return preference === "dark"
    || (preference === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
}

function applyTheme(isDark) {
  document.documentElement.classList.toggle("dark-theme", isDark);
  $$("[data-theme-toggle]").forEach((button) => {
    button.innerHTML = uiIcon(isDark ? "sun" : "moon");
    button.setAttribute("aria-label", isDark ? "Activar tema claro" : "Activar tema oscuro");
    button.title = isDark ? "Cambiar a tema claro" : "Cambiar a tema oscuro";
    button.setAttribute("aria-pressed", String(isDark));
  });
  if (typeof Chart !== "undefined") {
    const textColor = isDark ? "#c4cec7" : "#76817a";
    const gridColor = isDark ? "#354139" : "#eff2ee";
    Chart.defaults.color = textColor;
    Chart.defaults.borderColor = gridColor;
    Chart.defaults.plugins.tooltip.backgroundColor = isDark ? "#26312a" : "rgba(23, 33, 29, .92)";
    Chart.defaults.plugins.tooltip.titleColor = isDark ? "#f5f7f5" : "#fff";
    Chart.defaults.plugins.tooltip.bodyColor = isDark ? "#e1e9e3" : "#fff";
    Chart.defaults.plugins.tooltip.borderColor = isDark ? "#46544a" : "transparent";
    Chart.defaults.plugins.tooltip.borderWidth = isDark ? 1 : 0;
    [assetTypeChart, tickerCompositionChart, portfolioTypeChart, historyChart, globalHistoryChart, dividendTickerChart, dividendCumulativeChart]
      .filter(Boolean)
      .forEach((chart) => {
        const isHistoryChart = chart === historyChart || chart === globalHistoryChart;
        const historyGridColor = isDark
          ? "rgba(197, 211, 199, 0.07)"
          : "rgba(80, 95, 84, 0.045)";
        Object.values(chart.options.scales || {}).forEach((scale) => {
          if (scale.ticks) scale.ticks.color = textColor;
          if (scale.grid && scale.grid.display !== false) {
            scale.grid.color = isHistoryChart ? historyGridColor : gridColor;
          }
        });
        chart.update();
      });
  }
}

function applyThemePreference(preference) {
  if (!["light", "dark", "system"].includes(preference)) return;
  localStorage.setItem(themeStorageKey, preference);
  $("#profile-theme-select").value = preference;
  applyTheme(isDarkThemePreference(preference));
}

async function setThemePreference(preference) {
  if (!["light", "dark", "system"].includes(preference)) return;
  if (!currentUser) {
    applyThemePreference(preference);
    return;
  }
  const selector = $("#profile-theme-select");
  const themeButtons = $$("[data-theme-toggle]");
  selector.disabled = true;
  themeButtons.forEach((button) => { button.disabled = true; });
  try {
    const result = await api("/api/auth/preferences", {
      method: "PATCH",
      body: JSON.stringify({ theme_preference: preference }),
    });
    applyThemePreference(result.theme_preference);
  } catch (error) {
    selector.value = getThemePreference();
    showToast(error.message, true);
  } finally {
    selector.disabled = false;
    themeButtons.forEach((button) => { button.disabled = false; });
  }
}

function setProfileMenuOpen(isOpen, restoreFocus = false) {
  $("#profile-theme-menu").classList.toggle("hidden", !isOpen);
  $("#profile-menu-trigger").setAttribute("aria-expanded", String(isOpen));
  if (isOpen) $("#profile-theme-select").focus();
  else if (restoreFocus) $("#profile-menu-trigger").focus();
}

function initializeTheme() {
  const preference = getThemePreference();
  $("#profile-theme-select").value = preference;
  applyTheme(isDarkThemePreference(preference));
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (event) => {
    if (localStorage.getItem(themeStorageKey) === "system") applyTheme(event.matches);
  });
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
    const error = new Error(message);
    error.status = response.status;
    throw error;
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
  $("#auth-submit").innerHTML = `${signup ? "Crear cuenta" : "Iniciar sesión"} ${uiIcon("arrow-up-right", 16)}`;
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
  if (confirmationResolver) settleConfirmation(false);
  else $("#confirm-modal").classList.add("hidden");
}

function requestConfirmation(title, description, confirmLabel = "Eliminar") {
  $("#confirm-title").textContent = title;
  $("#confirm-description").textContent = description;
  $("#confirm-accept").innerHTML = `${uiIcon("trash", 14, "leading-icon")}${esc(confirmLabel)}`;
  confirmationTrigger = document.activeElement;
  $("#confirm-modal").classList.remove("hidden");
  return new Promise((resolve) => {
    confirmationResolver = resolve;
    $("#confirm-cancel").focus();
  });
}

function settleConfirmation(confirmed) {
  const resolve = confirmationResolver;
  const trigger = confirmationTrigger;
  confirmationResolver = null;
  confirmationTrigger = null;
  $("#confirm-modal").classList.add("hidden");
  if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
  if (resolve) resolve(confirmed);
}

async function enterApp(email, themePreference) {
  currentUser = email;
  if (["light", "dark", "system"].includes(themePreference)) {
    applyThemePreference(themePreference);
  }
  assetNameRequestId += 1;
  assetNames = {};
  assetNamesLoaded = false;
  $("#user-email").textContent = email;
  $("#landing").classList.add("hidden");
  $("#app-shell").classList.remove("hidden");
  closeModals();
  try {
    await loadWorkspace();
  } catch (error) {
    $("#landing").classList.remove("hidden");
    $("#app-shell").classList.add("hidden");
    throw error;
  }
}

function setWorkspaceLoading(isLoading, message = "Cargando tus carteras…") {
  if (isLoading) {
    workspaceLoadingCount += 1;
    $("#loading-message").textContent = message;
  } else {
    workspaceLoadingCount = Math.max(0, workspaceLoadingCount - 1);
  }
  $("#app-loading").classList.toggle("hidden", workspaceLoadingCount === 0);
  $("#app-shell").setAttribute("aria-busy", String(workspaceLoadingCount > 0));
}

async function loadWorkspace() {
  setWorkspaceLoading(true);
  try {
    const [overview, transactionRows, dividendRows] = await Promise.all([
      api("/api/overview"),
      api("/api/transactions"),
      api("/api/dividends"),
    ]);
    overviewData = overview;
    transactions = transactionRows;
    dividends = dividendRows;
    renderWorkspace();
    void loadAssetNames();
    await Promise.all([portfolioHistoryPromise, globalHistoryPromise]);
  } finally {
    setWorkspaceLoading(false);
  }
}

async function loadAssetNames() {
  const requestId = ++assetNameRequestId;
  try {
    const result = await api("/api/asset-names");
    if (requestId !== assetNameRequestId) return;
    assetNames = result.names || {};
    assetNamesLoaded = true;
    renderAssetNameViews();
  } catch (error) {
    if (requestId === assetNameRequestId) {
      assetNamesLoaded = true;
      renderAssetNameViews();
      showToast(`No se pudieron cargar los nombres de los activos: ${error.message}`, true);
    }
  }
}

function renderAssetNameViews() {
  renderOverview();
  renderTransactions();
  renderDividends();
  const portfolio = overviewData.portfolios.find((item) => item.id === selectedPortfolioId);
  if (portfolio) renderPortfolioDetails(portfolio);
  if (currentPage === "positions") renderPositions();
}

function renderWorkspace() {
  if (selectedPortfolioId && !overviewData.portfolios.some((item) => item.id === selectedPortfolioId)) {
    selectedPortfolioId = null;
    expandedPortfolioId = null;
    $("#filter-portfolio").value = "";
    $("#dividend-filter-portfolio").value = "";
  }
  populatePortfolioFilters();
  renderOverview();
  renderTransactions();
  renderDividends();
  const portfolio = overviewData.portfolios.find((item) => item.id === selectedPortfolioId);
  if (portfolio) {
    $("#selected-portfolio").classList.remove("hidden");
    if (historyChart) historyChart.destroy();
    historyChart = null;
    $("#portfolio-history-chart").parentElement.classList.add("hidden");
    $("#portfolio-history-series-controls").classList.add("hidden");
    $("#portfolio-history-warning").classList.add("hidden");
    $("#portfolio-history-empty").textContent = "Cargando evolución de la cartera…";
    $("#portfolio-history-empty").classList.remove("hidden");
    renderPortfolioDetails(portfolio);
    portfolioHistoryPromise = loadHistory();
    globalHistoryPromise = Promise.resolve();
  } else {
    $("#selected-portfolio").classList.add("hidden");
    if (historyChart) historyChart.destroy();
    historyChart = null;
    portfolioHistoryRequestId += 1;
    $("#portfolio-history-chart").parentElement.classList.add("hidden");
    $("#portfolio-history-warning").classList.add("hidden");
    $("#portfolio-history-empty").classList.add("hidden");
    $("#portfolio-history-series-controls").classList.add("hidden");
    portfolioHistoryPromise = Promise.resolve();
    globalHistoryPromise = loadGlobalHistory();
  }
  updatePageContext();
}

function renderSidebarPortfolios() {
  $("#sidebar-portfolios").innerHTML = overviewData.portfolios.map((portfolio) => {
    const expanded = portfolio.id === expandedPortfolioId;
    const selected = portfolio.id === selectedPortfolioId;
    return `
      <div class="sidebar-portfolio-group">
        <button class="portfolio-nav${selected ? " active" : ""}" data-select-portfolio="${portfolio.id}" aria-expanded="${expanded}" aria-current="${selected ? "page" : "false"}">
          <i></i><span class="portfolio-nav-name">${esc(portfolio.name)}</span><span class="portfolio-nav-chevron">${uiIcon(expanded ? "chevron-down" : "chevron-right", 14)}</span>
        </button>
        ${expanded ? `<div class="portfolio-submenu"><button class="portfolio-subnav${selected && currentPage === "overview" ? " active" : ""}" type="button" data-open-portfolio-summary="${portfolio.id}">${uiIcon("layout-dashboard", 14)} Resumen</button><button class="portfolio-subnav${selected && currentPage === "positions" ? " active" : ""}" type="button" data-open-positions="${portfolio.id}">${uiIcon("briefcase", 14)} Posiciones <small>${portfolio.positions.length}</small></button><button class="portfolio-subnav${selected && currentPage === "transactions" ? " active" : ""}" type="button" data-open-portfolio-transactions="${portfolio.id}">${uiIcon("arrow-left-right", 14)} Movimientos</button></div>` : ""}
      </div>
    `;
  }).join("");
}

function renderOverview() {
  const portfolio = overviewData.portfolios.find((item) => item.id === selectedPortfolioId);
  const positions = portfolio
    ? portfolio.positions
    : overviewData.portfolios.flatMap((item) => item.positions);
  const scoped = Boolean(portfolio);
  $("#page-overview").classList.toggle("portfolio-scoped", scoped);
  $("#global-history-panel").classList.toggle("hidden", scoped);
  $("#overview-eyebrow").textContent = scoped ? "CARTERA SELECCIONADA" : "VISTA GENERAL";
  $("#overview-title").innerHTML = scoped
    ? `Tu cartera <span>${esc(portfolio.name)}</span>`
    : "Tu patrimonio <span>en perspectiva.</span>";
  $("#overview-description").textContent = scoped
    ? `Resumen, movimientos y dividendos de tu estrategia ${portfolio.strategy}.`
    : "Una visión clara de cómo evoluciona cada una de tus inversiones.";

  $("#total-value").textContent = money(portfolio ? portfolio.value : overviewData.total_value);
  assetCategories = Object.fromEntries(
    (overviewData.asset_catalog || []).map((asset) => [asset.ticker, asset.asset_type])
  );
  if (portfolio) {
    $("#total-value-label").textContent = "VALOR DE CARTERA";
    $("#total-value-caption").textContent = "Valor de mercado de sus posiciones";
    $("#portfolio-count-label").textContent = "DINERO INVERTIDO";
    $("#portfolio-count").textContent = money(portfolio.invested_value);
    $("#portfolio-count-caption").textContent = "Coste de las posiciones abiertas";
    $("#asset-count-label").textContent = "REVALORIZACIÓN";
    $("#asset-count").textContent = money(portfolio.unrealized_gain);
    $("#asset-count-caption").textContent = !portfolio.positions.length
      ? "Sin posiciones abiertas"
      : portfolio.unrealized_gain_percent === null
        ? "Sin cotizaciones disponibles"
        : `${signedPercent(portfolio.unrealized_gain_percent)} sobre el coste${portfolio.profitability_complete === false ? " (parcial)" : ""}`;
    $("#asset-count").classList.toggle("change-up", portfolio.unrealized_gain > 0);
    $("#asset-count").classList.toggle("change-down", portfolio.unrealized_gain < 0);
    $("#strategy-count-label").textContent = "DIVIDENDOS COBRADOS";
    $("#strategy-count").textContent = money(portfolio.dividends_received);
    $("#strategy-count-caption").textContent = "Ingresos registrados en esta cartera";
  } else {
    $("#total-value-label").textContent = "VALOR TOTAL DE CARTERA";
    $("#total-value-caption").textContent = "Valor de mercado de tus activos";
    $("#portfolio-count-label").textContent = "CARTERAS ACTIVAS";
    $("#portfolio-count").textContent = overviewData.portfolios.length;
    $("#portfolio-count-caption").textContent = "Objetivos de inversión";
    $("#asset-count-label").textContent = "ACTIVOS EN CARTERA";
    $("#asset-count").textContent = positions.length;
    $("#asset-count-caption").textContent = "Posiciones abiertas";
    $("#asset-count").classList.remove("change-up", "change-down");
    $("#strategy-count-label").textContent = "ESTRATEGIAS";
    $("#strategy-count").textContent = new Set(overviewData.portfolios.map((item) => item.strategy)).size;
    $("#strategy-count-caption").textContent = "Formas de invertir";
  }
  $("#portfolio-directory").classList.toggle("hidden", scoped);
  $("#empty-portfolios").classList.toggle("hidden", overviewData.portfolios.length > 0);
  $("#portfolio-list").classList.toggle("hidden", overviewData.portfolios.length === 0);
  $("#portfolio-list").innerHTML = overviewData.portfolios.map((portfolio) => `
    <div class="portfolio-card-row">
      <div class="portfolio-card-name"><span class="portfolio-symbol">${esc(portfolio.name.slice(0, 1).toUpperCase())}</span><span><b>${esc(portfolio.name)}</b><small>${esc(portfolio.strategy)} · ${portfolio.positions.length} activos</small></span></div>
      <span class="portfolio-amount">${money(portfolio.value)}</span>
      <button class="portfolio-arrow" data-open-portfolio="${portfolio.id}" aria-label="Ver cartera ${esc(portfolio.name)}">${uiIcon("arrow-right", 17)}</button>
    </div>
  `).join("");
  const selectedTickers = new Set(positions.map((position) => position.ticker));
  const missing = (overviewData.quotes_unavailable || []).filter((ticker) => !scoped || selectedTickers.has(ticker));
  const stale = (overviewData.quotes_stale || []).filter((ticker) => !scoped || selectedTickers.has(ticker));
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
  if (expandedPortfolioId && !overviewData.portfolios.some((item) => item.id === expandedPortfolioId)) {
    expandedPortfolioId = null;
  }
  renderSidebarPortfolios();
}

function renderComposition() {
  const portfolio = overviewData.portfolios.find((item) => item.id === selectedPortfolioId);
  $("#portfolio-type-composition-panel").classList.toggle("hidden", Boolean(portfolio));
  let tickerRows = overviewData.assets || [];
  let assetTypeRows = overviewData.asset_types || [];
  if (portfolio) {
    tickerRows = portfolio.positions
      .filter((position) => position.market_value != null)
      .map((position) => ({ name: position.ticker, value: position.market_value }));
    const typeValues = new Map();
    portfolio.positions.forEach((position) => {
      if (position.market_value != null) {
        typeValues.set(position.asset_type, (typeValues.get(position.asset_type) || 0) + position.market_value);
      }
    });
    assetTypeRows = [...typeValues].map(([name, value]) => ({ name, value }));
  }
  if (assetTypeChart) assetTypeChart.destroy();
  if (tickerCompositionChart) tickerCompositionChart.destroy();
  if (portfolioTypeChart) portfolioTypeChart.destroy();
  assetTypeChart = renderCompositionDonut(
    "#asset-type-chart",
    "#asset-type-legend",
    "#asset-type-total",
    assetTypeRows,
    (name) => assetTypeNames[name] || name,
    portfolio
  );
  tickerCompositionChart = renderCompositionDonut(
    "#ticker-composition-chart",
    "#ticker-composition-legend",
    "#ticker-composition-total",
    tickerRows,
    (name) => assetNames[name] || name,
    portfolio
  );
  portfolioTypeChart = portfolio ? null : renderCompositionDonut(
    "#portfolio-type-chart",
    "#portfolio-type-legend",
    "#portfolio-type-total",
    overviewData.strategies || [],
    (name) => name,
    null,
    "Crea carteras para ver su distribución."
  );
}

function renderCompositionDonut(canvasSelector, legendSelector, totalSelector, rows, labelFor, portfolio, emptyMessage) {
  const orderedRows = [...rows].sort((a, b) => b.value - a.value);
  const colors = orderedRows.map((_, index) => palette[index % palette.length]);
  const total = orderedRows.reduce((sum, row) => sum + row.value, 0);
  $(totalSelector).textContent = compositionMode === "percentage"
    ? (total > 0 ? "100%" : "0%")
    : money(total);
  $(totalSelector).nextElementSibling.textContent = compositionMode === "percentage" ? "del total" : "valor total";
  $(legendSelector).innerHTML = orderedRows.length ? orderedRows.map((row, index) => `
    <div class="legend-row"><i class="legend-dot" style="background:${colors[index]}"></i><span>${esc(labelFor(row.name))}</span><b>${compositionMode === "percentage" ? percentageText(row.value, total) : money(row.value)}</b></div>
  `).join("") : `<div class="empty-state">${emptyMessage || (portfolio ? "No hay posiciones cotizadas para mostrar." : "Añade activos para ver la distribución.")}</div>`;
  if (typeof Chart === "undefined" || orderedRows.length === 0) return null;
  return new Chart($(canvasSelector), {
    type: "doughnut",
    data: {
      labels: orderedRows.map((row) => labelFor(row.name)),
      datasets: [{ data: orderedRows.map((row) => row.value), backgroundColor: colors, borderWidth: 0, hoverOffset: 4 }],
    },
    options: {
      cutout: "76%",
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (context) => compositionMode === "percentage"
              ? `${context.label}: ${percentageText(Number(context.raw), total)}`
              : `${context.label}: ${money(context.raw)}`,
          },
        },
      },
    },
  });
}

function renderPortfolioDetails(portfolio) {
  if (!portfolio) return;
  const positionsLink = $("#open-positions-section");
  positionsLink.dataset.openPositions = portfolio.id;
  positionsLink.innerHTML = `Posiciones <small>${portfolio.positions.length}</small>${uiIcon("arrow-up-right", 14)}`;
  positionsLink.setAttribute("aria-label", `Abrir posiciones de ${portfolio.name}`);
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
        <b>${esc(position.ticker)} <i class="asset-type-pill">${assetType}</i></b>
        ${assetNameMarkup(position.ticker)}
        <small>${number(position.quantity)} unidades · coste medio ${money(position.average_cost)}</small>
        <span class="position-row-actions">
          <button class="position-delete-link" type="button" data-delete-position="${portfolio.id}" data-position-ticker="${esc(position.ticker)}">${uiIcon("trash", 13, "leading-icon")}Eliminar</button>
        </span>
      </span>
      <span class="position-current">${money(position.price)}</span>
      <b class="position-market-value">${money(position.market_value)}</b>
      <span class="${changeClass}">${change === null ? "—" : `${change >= 0 ? "+" : ""}${number(change, 2)}%`}</span>
    </div>`;
  }).join("") : `<div class="empty-state">Aún no hay posiciones en esta cartera.</div>`;
}

function openPortfolio(id) {
  selectPortfolioScope(Number(id));
  showPage("overview");
}

function selectPortfolioScope(id) {
  const nextId = id === null ? null : Number(id);
  if (nextId !== null && !overviewData.portfolios.some((item) => item.id === nextId)) return;
  if (nextId !== selectedPortfolioId) {
    $("#filter-ticker").value = "";
    $("#filter-side").value = "";
    $("#dividend-filter-ticker").value = "";
    $("#filter-portfolio").value = "";
    $("#dividend-filter-portfolio").value = "";
  }
  selectedPortfolioId = nextId;
  expandedPortfolioId = nextId;
  renderWorkspace();
}

function clearPortfolioScope() {
  selectPortfolioScope(null);
  showPage("overview");
}

function updatePageContext() {
  const titles = { overview: "Resumen", transactions: "Movimientos", dividends: "Dividendos", positions: "Posiciones" };
  $("#page-title").textContent = titles[currentPage];
  const portfolio = overviewData.portfolios.find((item) => item.id === selectedPortfolioId);
  $("#portfolio-scope-badge").classList.toggle("hidden", !portfolio);
  $("#portfolio-scope-name").textContent = portfolio ? portfolio.name : "";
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
  const sortBy = $("#position-sort").value;
  const sortedPositions = [...portfolio.positions].sort((left, right) => {
    const leftName = assetNames[left.ticker] || left.ticker;
    const rightName = assetNames[right.ticker] || right.ticker;
    if (sortBy === "name") {
      return leftName.localeCompare(rightName, "es", { sensitivity: "base" })
        || left.ticker.localeCompare(right.ticker);
    }
    const valueFor = (position) => {
      if (position.market_value == null) return null;
      if (sortBy === "market-value") return Number(position.market_value);
      if (sortBy === "gain") {
        return Number(position.market_value) - Number(position.quantity) * Number(position.average_cost);
      }
      return position.change_percent == null ? null : Number(position.change_percent);
    };
    const leftValue = valueFor(left);
    const rightValue = valueFor(right);
    if (leftValue == null) return rightValue == null ? leftName.localeCompare(rightName, "es") : 1;
    if (rightValue == null) return -1;
    return rightValue - leftValue || leftName.localeCompare(rightName, "es");
  });
  $("#positions-list").innerHTML = sortedPositions.map((position) => {
    const assetType = assetTypeNames[position.asset_type] || "Acción";
    const purchases = openPurchaseLots(portfolio.id, position.ticker);
    const positionDividends = dividends
      .filter((item) => item.portfolio_id === portfolio.id && item.ticker === position.ticker)
      .sort((left, right) => right.paid_at.localeCompare(left.paid_at) || right.id - left.id);
    const dividendTotal = positionDividends.reduce((sum, item) => sum + Number(item.amount), 0);
    const positionGain = position.market_value == null
      ? null
      : position.market_value - position.quantity * position.average_cost;
    const positionGainPercent = position.market_value == null
      ? null
      : position.change_percent;
    const purchaseRows = purchases.map(({ transaction, openQuantity }) => {
      const currentValue = openQuantity > 0 && position.price != null
        ? openQuantity * position.price
        : null;
      const costBasis = openQuantity * transaction.price;
      const gain = currentValue == null ? null : currentValue - costBasis;
      const gainPercent = gain == null || costBasis <= 0 ? null : gain / costBasis * 100;
      return `
        <tr>
          <td>${formatDate(transaction.traded_at)}</td>
          <td>${esc(transaction.bank || "—")}</td>
          <td>${number(transaction.quantity)}</td>
          <td>${openQuantity > 0 ? number(openQuantity) : '<span class="position-lot-closed">Sin unidades</span>'}</td>
          <td>${money(transaction.price)}</td>
          <td>${money(position.price)}</td>
          <td>${money(currentValue)}</td>
          <td><span class="${trendClass(gain)}">${signedMoney(gain)}<small>${signedPercent(gainPercent)}</small></span></td>
          <td class="position-purchase-actions">
            <button type="button" class="position-edit-link" data-edit-transaction="${transaction.id}" aria-label="Editar compra de ${esc(position.ticker)}" title="Editar compra">${uiIcon("pencil", 14)}</button>
            <button type="button" class="position-delete-link" data-delete-transaction="${transaction.id}" data-transaction-ticker="${esc(position.ticker)}" aria-label="Borrar compra de ${esc(position.ticker)}">${uiIcon("trash", 13, "leading-icon")}Borrar</button>
          </td>
        </tr>
      `;
    }).join("");
    return `<details class="position-history-card" ${position.ticker === focusTicker ? "open" : ""}>
      <summary class="position-history-summary">
        <span class="position-history-asset"><b>${esc(position.ticker)} <i class="asset-type-pill">${assetType}</i></b>${assetNameMarkup(position.ticker)}<small>${number(position.quantity)} unidades actuales</small></span>
        <span class="position-history-metric"><small>PRECIO MEDIO</small><b>${money(position.average_cost)}</b></span>
        <span class="position-history-metric"><small>PRECIO ACTUAL</small><b>${money(position.price)}</b></span>
        <span class="position-history-metric"><small>VALOR ACTUAL</small><b>${money(position.market_value)}</b></span>
        <span class="position-history-metric position-return-metric"><small>REVALORIZACIÓN</small><b class="${trendClass(positionGain)}">${signedMoney(positionGain)}</b><small class="${trendClass(positionGainPercent)}">${signedPercent(positionGainPercent)}</small></span>
        <span class="position-history-toggle">${purchases.length} ${purchases.length === 1 ? "compra" : "compras"} ${uiIcon("chevron-down", 14)}</span>
      </summary>
      <div class="position-purchases">
        <div class="position-purchases-heading"><b>Compras registradas</b><span>${purchases.length}</span><button class="position-delete-link" type="button" data-delete-position="${portfolio.id}" data-position-ticker="${esc(position.ticker)}">${uiIcon("trash", 13, "leading-icon")}Eliminar posición</button></div>
        ${purchases.length ? `<div class="table-scroll"><table><thead><tr><th>FECHA</th><th>BANCO</th><th>UNIDADES COMPRADAS</th><th>UNIDADES ACTUALES</th><th>PRECIO DE COMPRA</th><th>PRECIO ACTUAL</th><th>VALOR ACTUAL</th><th>REVALORIZACIÓN</th><th>ACCIONES</th></tr></thead><tbody>${purchaseRows}</tbody></table></div>` : `<div class="position-purchases-empty">No hay compras registradas para este activo.</div>`}
      </div>
      <section class="position-dividend-history" aria-label="Dividendos recibidos de ${esc(position.ticker)}">
        <div class="position-purchases-heading"><b>Dividendos recibidos</b><span>${positionDividends.length} ${positionDividends.length === 1 ? "pago" : "pagos"} · ${money(dividendTotal)}</span></div>
        ${positionDividends.length ? `<div class="table-scroll"><table><thead><tr><th>FECHA DE COBRO</th><th>IMPORTE</th><th>NOTAS</th></tr></thead><tbody>${positionDividends.map((item) => `<tr><td>${formatDate(item.paid_at)}</td><td>${money(item.amount)}</td><td>${esc(item.notes || "—")}</td></tr>`).join("")}</tbody></table></div>` : `<div class="position-purchases-empty">No hay dividendos registrados para este activo.</div>`}
      </section>
    </details>`;
  }).join("");
}

function openPurchaseLots(portfolioId, ticker) {
  const history = transactions
    .filter((item) => item.portfolio_id === portfolioId && item.ticker === ticker)
    .sort((a, b) => a.traded_at.localeCompare(b.traded_at) || a.id - b.id);
  const lots = [];
  let openQuantity = 0;
  history.forEach((transaction) => {
    const quantity = Number(transaction.quantity);
    if (transaction.side === "BUY") {
      const lot = { transaction, openQuantity: quantity };
      lots.push(lot);
      openQuantity += quantity;
      return;
    }
    if (openQuantity <= 0) return;
    const remainingQuantity = Math.max(0, openQuantity - quantity);
    const remainingRatio = remainingQuantity / openQuantity;
    lots.forEach((lot) => {
      lot.openQuantity *= remainingRatio;
      if (lot.openQuantity < 1e-10) lot.openQuantity = 0;
    });
    openQuantity = remainingQuantity;
  });
  return lots;
}

function renderHistorySeriesLegend(container, chart) {
  container.innerHTML = `
    <div class="history-series-toolbar">
      <span>Series visibles</span>
      <button type="button" data-history-series-action="all">Seleccionar todas</button>
    </div>
    <div class="history-series-list">
      ${chart.data.datasets.map((dataset, index) => `
        <label class="history-series-option">
          <input type="checkbox" data-history-series-index="${index}" checked aria-label="Mostrar ${esc(dataset.label)}">
          <span class="history-series-swatch" style="--series-color:${dataset.borderColor}"></span>
          <span>${esc(dataset.label)}</span>
        </label>
      `).join("")}
    </div>
  `;
  container.classList.remove("hidden");
  container.querySelectorAll("[data-history-series-index]").forEach((checkbox) => {
    checkbox.addEventListener("change", () => {
      const index = Number(checkbox.dataset.historySeriesIndex);
      chart.setDatasetVisibility(index, checkbox.checked);
      chart.update();
    });
  });
  container.querySelector("[data-history-series-action='all']").addEventListener("click", () => {
    chart.data.datasets.forEach((_, index) => chart.setDatasetVisibility(index, true));
    container.querySelectorAll("[data-history-series-index]").forEach((checkbox) => {
      checkbox.checked = true;
    });
    chart.update();
  });
}

function drawHistoryChart(canvas, series, grouped = false, seriesLegend = null) {
  const colors = palette;
  const labels = series[0]?.points.map((point) =>
    new Date(`${point.date}T12:00:00`).toLocaleDateString("es-ES", {
      day: "numeric",
      month: "short",
      year: "numeric",
    })
  ) || [];
  const historyGridColor = document.documentElement.classList.contains("dark-theme")
    ? "rgba(197, 211, 199, 0.07)"
    : "rgba(80, 95, 84, 0.045)";
  const historyTextColor = document.documentElement.classList.contains("dark-theme")
    ? "#aeb9b0"
    : "#7c887f";
  const chart = new Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: series.map((item, index) => ({
        label: item.name,
        data: item.points.map((point) => point.value),
        borderColor: colors[index % colors.length],
        backgroundColor: `${colors[index % colors.length]}24`,
        fill: true,
        tension: .25,
        pointRadius: 0,
        pointHoverRadius: 5,
        pointHitRadius: 12,
        borderWidth: 2.5,
        spanGaps: true,
      })),
    },
    options: {
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false, axis: "x" },
      animation: { duration: 350, easing: "easeOutQuart" },
      plugins: {
        legend: {
          display: grouped && !seriesLegend,
        },
        tooltip: {
          mode: "index",
          intersect: false,
          displayColors: true,
          padding: 11,
          cornerRadius: 9,
          titleFont: { size: 12, weight: "700" },
          bodyFont: { size: 11, weight: "500" },
          callbacks: {
            title: (items) => {
              const point = series[0]?.points[items[0]?.dataIndex];
              return point
                ? new Date(`${point.date}T12:00:00`).toLocaleDateString("es-ES", {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })
                : "";
            },
            label: (context) => `${context.dataset.label}: ${money(context.parsed.y)}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            maxTicksLimit: 5,
            maxRotation: 0,
            minRotation: 0,
            padding: 8,
            color: historyTextColor,
            font: { size: 10, weight: "500" },
          },
          border: { display: false },
        },
        y: {
          grid: { color: historyGridColor, drawTicks: false, dash: [3, 5] },
          ticks: {
            maxTicksLimit: 4,
            padding: 9,
            color: historyTextColor,
            font: { size: 10, weight: "500" },
            callback: (value) => axisMoney(value),
          },
          border: { display: false },
        },
      },
    },
  });
  if (grouped && seriesLegend) renderHistorySeriesLegend(seriesLegend, chart);
  return chart;
}

async function loadHistory() {
  const requestId = ++portfolioHistoryRequestId;
  const portfolioId = selectedPortfolioId;
  if (!portfolioId) return;
  const seriesLegend = $("#portfolio-history-series-controls");
  seriesLegend.classList.add("hidden");
  seriesLegend.innerHTML = "";
  const range = $("#portfolio-history-range").value;
  const groupBy = $("#portfolio-history-group").value;
  const groupLabels = {
    total: "Valor estimado de esta cartera a lo largo del tiempo",
    asset_type: "Evolución separada por tipo de activo",
    ticker: "Evolución separada por ticker",
  };
  $("#portfolio-history-description").textContent = groupLabels[groupBy];
  const query = new URLSearchParams({ range, group_by: groupBy });
  if (range === "custom") {
    const start = $("#portfolio-history-from").value;
    const end = $("#portfolio-history-to").value;
    if (!start || !end || start > end || end > localDateValue(new Date())) {
      $("#portfolio-history-range-error").textContent =
        "Selecciona un intervalo válido hasta hoy; la fecha inicial debe ser anterior a la final.";
      $("#portfolio-history-range-error").classList.remove("hidden");
      $("#portfolio-history-chart").parentElement.classList.add("hidden");
      $("#portfolio-history-empty").textContent = "Corrige las fechas para consultar la evolución.";
      $("#portfolio-history-empty").classList.remove("hidden");
      $("#portfolio-history-warning").classList.add("hidden");
      if (historyChart) historyChart.destroy();
      historyChart = null;
      return;
    }
    query.set("start", start);
    query.set("end", end);
  }
  $("#portfolio-history-range-error").classList.add("hidden");
  $("#portfolio-history-chart").parentElement.classList.add("hidden");
  $("#portfolio-history-empty").textContent = "Cargando evolución histórica…";
  $("#portfolio-history-empty").classList.remove("hidden");
  $("#portfolio-history-warning").classList.add("hidden");
  try {
    const history = await api(`/api/portfolios/${portfolioId}/history?${query}`);
    if (requestId !== portfolioHistoryRequestId || portfolioId !== selectedPortfolioId) return;
    const points = history.points || [];
    const warnings = [];
    if (history.stale_tickers?.length) {
      warnings.push(`Usando históricos guardados que pueden estar desactualizados: ${history.stale_tickers.join(", ")}.`);
    }
    if (history.unavailable_tickers?.length) {
      warnings.push(`No hay históricos disponibles para: ${history.unavailable_tickers.join(", ")}.`);
    }
    $("#portfolio-history-warning").textContent = warnings.join(" ");
    $("#portfolio-history-warning").classList.toggle("hidden", warnings.length === 0);
    if (historyChart) historyChart.destroy();
    historyChart = null;
    $("#portfolio-history-chart").parentElement.classList.toggle("hidden", points.length === 0);
    $("#portfolio-history-empty").classList.toggle("hidden", points.length > 0);
    if (points.length === 0) {
      seriesLegend.classList.add("hidden");
      $("#portfolio-history-empty").textContent = history.unavailable_tickers?.length
        ? "No hay datos históricos disponibles para dibujar la evolución."
        : "Todavía no hay datos históricos suficientes para esta cartera.";
      return;
    }
    if (typeof Chart === "undefined") return;
    const series = history.series?.length
      ? history.series
      : [{ name: "Valor de cartera", points }];
    historyChart = drawHistoryChart(
      $("#portfolio-history-chart"),
      series,
      groupBy !== "total",
      groupBy !== "total" ? seriesLegend : null
    );
  } catch (error) {
    if (requestId !== portfolioHistoryRequestId || portfolioId !== selectedPortfolioId) return;
    seriesLegend.classList.add("hidden");
    seriesLegend.innerHTML = "";
    if (historyChart) historyChart.destroy();
    historyChart = null;
    $("#portfolio-history-chart").parentElement.classList.add("hidden");
    $("#portfolio-history-warning").classList.add("hidden");
    $("#portfolio-history-empty").textContent = "No se pudo cargar la evolución histórica.";
    $("#portfolio-history-empty").classList.remove("hidden");
    showToast(error.message, true);
  }
}

async function loadGlobalHistory() {
  const requestId = ++globalHistoryRequestId;
  const seriesLegend = $("#global-history-series-controls");
  seriesLegend.classList.add("hidden");
  seriesLegend.innerHTML = "";
  if (selectedPortfolioId) return;
  const range = $("#global-history-range").value;
  const groupBy = $("#global-history-group").value;
  const groupLabels = {
    total: "Valor estimado de todas tus carteras a lo largo del tiempo",
    asset_type: "Evolución separada por tipo de activo",
    ticker: "Evolución separada por ticker",
    portfolio: "Evolución separada por cartera",
  };
  $("#global-history-description").textContent = groupLabels[groupBy];
  const query = new URLSearchParams({ range, group_by: groupBy });
  if (range === "custom") {
    const start = $("#global-history-from").value;
    const end = $("#global-history-to").value;
    if (!start || !end || start > end || end > localDateValue(new Date())) {
      $("#global-history-range-error").textContent =
        "Selecciona un intervalo válido hasta hoy; la fecha inicial debe ser anterior a la final.";
      $("#global-history-range-error").classList.remove("hidden");
      $("#global-history-chart").parentElement.classList.add("hidden");
      $("#global-history-empty").textContent = "Corrige las fechas para consultar la evolución.";
      $("#global-history-empty").classList.remove("hidden");
      return;
    }
    query.set("start", start);
    query.set("end", end);
  }
  $("#global-history-range-error").classList.add("hidden");
  $("#global-history-chart").parentElement.classList.add("hidden");
  $("#global-history-empty").textContent = "Cargando evolución histórica…";
  $("#global-history-empty").classList.remove("hidden");
  $("#global-history-warning").classList.add("hidden");
  try {
    const history = await api(`/api/history?${query}`);
    if (requestId !== globalHistoryRequestId || selectedPortfolioId) return;
    const points = history.points || [];
    const warnings = [];
    if (history.stale_tickers?.length) {
      warnings.push(`Usando históricos guardados que pueden estar desactualizados: ${history.stale_tickers.join(", ")}.`);
    }
    if (history.unavailable_tickers?.length) {
      warnings.push(`No hay históricos disponibles para: ${history.unavailable_tickers.join(", ")}.`);
    }
    $("#global-history-warning").textContent = warnings.join(" ");
    $("#global-history-warning").classList.toggle("hidden", warnings.length === 0);
    if (globalHistoryChart) globalHistoryChart.destroy();
    globalHistoryChart = null;
    $("#global-history-chart").parentElement.classList.toggle("hidden", points.length === 0);
    $("#global-history-empty").classList.toggle("hidden", points.length > 0);
    if (points.length === 0) {
      seriesLegend.classList.add("hidden");
      $("#global-history-empty").textContent = history.unavailable_tickers?.length
        ? "No hay datos históricos disponibles para dibujar la evolución."
        : "Todavía no hay datos históricos suficientes para tus carteras.";
      return;
    }
    if (typeof Chart !== "undefined") {
      const series = history.series?.length
        ? history.series
        : [{ name: "Patrimonio total", points }];
      globalHistoryChart = drawHistoryChart(
        $("#global-history-chart"),
        series,
        groupBy !== "total",
        groupBy !== "total" ? seriesLegend : null
      );
    }
  } catch (error) {
    if (requestId !== globalHistoryRequestId || selectedPortfolioId) return;
    seriesLegend.classList.add("hidden");
    seriesLegend.innerHTML = "";
    if (globalHistoryChart) globalHistoryChart.destroy();
    globalHistoryChart = null;
    $("#global-history-chart").parentElement.classList.add("hidden");
    $("#global-history-warning").classList.add("hidden");
    $("#global-history-empty").textContent = "No se pudo cargar la evolución histórica.";
    $("#global-history-empty").classList.remove("hidden");
    showToast(error.message, true);
  }
}

function populatePortfolioFilters() {
  const options = overviewData.portfolios.map((portfolio) => `<option value="${portfolio.id}">${esc(portfolio.name)}</option>`).join("");
  ["#filter-portfolio", "#dividend-filter-portfolio"].forEach((selector) => {
    const element = $(selector);
    const prior = element.value;
    element.innerHTML = `<option value="">Todas las carteras</option>${options}`;
    element.disabled = Boolean(selectedPortfolioId);
    const nextValue = selectedPortfolioId ? String(selectedPortfolioId) : prior;
    if ([...element.options].some((option) => option.value === nextValue)) element.value = nextValue;
  });
}

function renderTransactions() {
  const ticker = $("#filter-ticker").value.trim().toUpperCase();
  const scopedPortfolio = overviewData.portfolios.find((item) => item.id === selectedPortfolioId);
  $("#transactions-title").innerHTML = scopedPortfolio
    ? `Movimientos <span>de ${esc(scopedPortfolio.name)}.</span>`
    : "Movimientos <span>de inversión.</span>";
  $("#transactions-description").textContent = scopedPortfolio
    ? `Compras, ventas y dividendos registrados en ${scopedPortfolio.name}.`
    : "Compras, ventas y dividendos, siempre al día.";
  const portfolio = selectedPortfolioId ? String(selectedPortfolioId) : $("#filter-portfolio").value;
  const side = $("#filter-side").value;
  const filterKey = JSON.stringify([
    ticker,
    portfolio,
    side,
    $("#timeline-range").value,
    $("#timeline-from").value,
    $("#timeline-to").value,
  ]);
  if (filterKey !== transactionTimelineFilterKey) transactionTimelinePage = 0;
  transactionTimelineFilterKey = filterKey;
  const matchesFilters = (item) =>
    item.ticker.includes(ticker)
    && (!portfolio || String(item.portfolio_id) === portfolio);
  const rows = [
    ...transactions
      .filter((item) => matchesFilters(item) && side !== "DIVIDEND" && (!side || item.side === side))
      .map((item) => ({ ...item, isDividend: false })),
    ...dividends
      .filter((item) => matchesFilters(item) && (!side || side === "DIVIDEND"))
      .map((item) => ({
        ...item,
        side: "DIVIDEND",
        traded_at: item.paid_at,
        quantity: null,
        price: null,
        total: item.amount,
        isDividend: true,
      })),
  ].sort((left, right) =>
    right.traded_at.localeCompare(left.traded_at) || right.id - left.id
  );
  $("#transaction-count").textContent = `${rows.length} ${rows.length === 1 ? "movimiento" : "movimientos"}`;
  $("#transactions-empty").classList.toggle("hidden", rows.length > 0);
  $("#transactions-empty").textContent = transactions.length + dividends.length > 0
    ? "No hay movimientos que coincidan con los filtros seleccionados."
    : "Aún no tienes movimientos ni dividendos registrados.";
  $("#transactions-body").innerHTML = rows.map((item) => `
    <tr><td>${assetLabelMarkup(item.ticker)}${item.isDividend && item.notes ? `<small class="movement-note">${esc(item.notes)}</small>` : ""}</td><td>${esc(item.portfolio)}</td><td>${item.isDividend ? "—" : esc(item.bank || "—")}</td><td><span class="table-tag ${item.side === "SELL" ? "sell" : ""}">${item.isDividend ? "Dividendo" : item.side === "BUY" ? "Compra" : "Venta"}</span></td><td>${item.isDividend ? "—" : number(item.quantity)}</td><td>${item.isDividend ? "—" : money(item.price)}</td><td>${money(item.total)}</td><td>${formatDate(item.traded_at)}</td></tr>
  `).join("");
  renderTransactionTimeline(filterTimelineRange(rows), rows.length > 0);
  renderTransactionCalendar(rows);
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

function initializeGlobalHistoryDates() {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - 30);
  $("#global-history-from").value = localDateValue(start);
  $("#global-history-to").value = localDateValue(end);
}

function initializePortfolioHistoryDates() {
  const { from, to } = timelineDateRange(1);
  $("#portfolio-history-from").value = from;
  $("#portfolio-history-to").value = to;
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
    <div class="timeline-tooltip-heading"><b>${date}</b><span>${items.length} ${items.length === 1 ? "movimiento" : "movimientos"}</span></div>
    <div class="timeline-tooltip-operations">${items.map((item) => item.isDividend
      ? `<div class="timeline-tooltip-operation">
          <div class="timeline-tooltip-operation-heading">${assetLabelMarkup(item.ticker)}<span class="table-tag">Dividendo</span></div>
          <div class="timeline-tooltip-grid">
            <div class="timeline-detail-item"><small>CARTERA</small><strong>${esc(item.portfolio)}</strong></div>
            <div class="timeline-detail-item timeline-tooltip-total"><small>IMPORTE</small><strong>${money(item.total)}</strong></div>
            ${item.notes ? `<div class="timeline-detail-item timeline-tooltip-total"><small>NOTAS</small><strong>${esc(item.notes)}</strong></div>` : ""}
          </div>
        </div>`
      : `<div class="timeline-tooltip-operation">
          <div class="timeline-tooltip-operation-heading">${assetLabelMarkup(item.ticker)}<span class="table-tag ${item.side === "SELL" ? "sell" : ""}">${item.side === "BUY" ? "Compra" : "Venta"}</span></div>
          <div class="timeline-tooltip-grid">
            <div class="timeline-detail-item"><small>CARTERA</small><strong>${esc(item.portfolio)}</strong></div>
            <div class="timeline-detail-item"><small>BANCO</small><strong>${esc(item.bank || "—")}</strong></div>
            <div class="timeline-detail-item"><small>UNIDADES</small><strong>${number(item.quantity)}</strong></div>
            <div class="timeline-detail-item"><small>PRECIO</small><strong>${money(item.price)}</strong></div>
            <div class="timeline-detail-item timeline-tooltip-total"><small>TOTAL</small><strong>${money(item.total)}</strong></div>
          </div>
        </div>`
    ).join("")}</div>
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

function renderPagedTimeline(container, days, page, pageAttribute, renderEntry, emptyMarkup) {
  if (!days.length) {
    container.innerHTML = emptyMarkup;
    return 0;
  }
  const pageCount = Math.ceil(days.length / 10);
  const currentPage = Math.min(Math.max(0, page), pageCount - 1);
  const pageDays = days.slice(currentPage * 10, currentPage * 10 + 10);
  const previousButton = pageCount > 1
    ? `<button type="button" class="timeline-page-button" data-${pageAttribute}="${currentPage - 1}" aria-label="Diez fechas anteriores"${currentPage === 0 ? " disabled" : ""}>${uiIcon("chevron-left", 16)}</button>`
    : "";
  const nextButton = pageCount > 1
    ? `<button type="button" class="timeline-page-button" data-${pageAttribute}="${currentPage + 1}" aria-label="Diez fechas siguientes"${currentPage === pageCount - 1 ? " disabled" : ""}>${uiIcon("chevron-right", 16)}</button>`
    : "";
  const firstItem = currentPage * 10 + 1;
  const lastItem = Math.min(firstItem + 9, days.length);
  container.innerHTML = `
    <div class="timeline-carousel${pageCount > 1 ? " has-pages" : ""}">
      ${previousButton}
      <div class="timeline-viewport">
        <div class="timeline-track${pageDays.length === 1 ? " single" : ""}" style="--timeline-columns:${pageDays.length}">
          ${pageDays.map(renderEntry).join("")}
        </div>
      </div>
      ${nextButton}
    </div>
    ${pageCount > 1 ? `<div class="timeline-page-caption">Mostrando ${firstItem}–${lastItem} de ${days.length} fechas</div>` : ""}
  `;
  return currentPage;
}

function timelineDateMarkup(day) {
  const date = new Date(`${day}T12:00:00`);
  const compactDate = date.toLocaleDateString("es-ES", { day: "2-digit", month: "short" });
  return `<span class="timeline-date"><span class="timeline-date-full">${esc(formatDate(day))}</span><span class="timeline-date-compact">${esc(compactDate)}</span></span>`;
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
    transactionTimelinePage = 0;
    return;
  }
  ordered.forEach((item) => {
    const sameDay = timelineTransactionsByDate.get(item.traded_at) || [];
    sameDay.push(item);
    timelineTransactionsByDate.set(item.traded_at, sameDay);
  });
  const days = [...timelineTransactionsByDate];
  transactionTimelinePage = renderPagedTimeline(
    timeline,
    days,
    transactionTimelinePage,
    "transaction-timeline-page",
    ([day, items]) => {
      const date = formatDate(day);
      const side = items.every((item) => item.isDividend)
        ? "DIVIDEND"
        : items.every((item) => !item.isDividend && item.side === "SELL")
          ? "SELL"
          : items.every((item) => !item.isDividend && item.side === "BUY")
            ? "BUY"
            : "MIXED";
      const label = items.length === 1
        ? `${items[0].ticker} · ${items[0].isDividend ? "Dividendo" : items[0].side === "BUY" ? "Compra" : "Venta"}`
        : `${items.length} movimientos`;
      return `<button type="button" class="timeline-event" data-side="${side}" data-timeline-date="${day}" aria-label="${esc(`${date}: ${items.length} ${items.length === 1 ? "movimiento" : "movimientos"}`)}">
        <span class="timeline-point" aria-hidden="true"></span>
        ${timelineDateMarkup(day)}
        <span class="timeline-label">${esc(label)}${items.length === 1 ? assetNameMarkup(items[0].ticker) : ""}</span>
      </button>`;
    },
    "",
  );
}

function renderTransactionCalendar(rows) {
  transactionEventsByDate = new Map();
  rows.forEach((item) => {
    if (!transactionEventsByDate.has(item.traded_at)) transactionEventsByDate.set(item.traded_at, []);
    transactionEventsByDate.get(item.traded_at).push(item);
  });
  const latestDate = [...transactionEventsByDate.keys()].sort().at(-1);
  if (latestDate) {
    transactionCalendarMonth = latestDate.slice(0, 7);
    selectedTransactionDate = latestDate;
  } else if (!transactionCalendarMonth) {
    const today = new Date();
    transactionCalendarMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
    selectedTransactionDate = null;
  } else {
    selectedTransactionDate = null;
  }
  renderTransactionCalendarGrid();
  renderTransactionDayDetails(selectedTransactionDate);
}

function renderTransactionCalendarGrid() {
  const [year, month] = transactionCalendarMonth.split("-").map(Number);
  const monthDate = new Date(year, month - 1, 1);
  $("#transaction-calendar-month").textContent = monthDate.toLocaleDateString("es-ES", { month: "long", year: "numeric" });

  const datesInMonth = [...transactionEventsByDate.keys()].filter((day) => day.startsWith(transactionCalendarMonth)).sort();
  if (!selectedTransactionDate || !transactionEventsByDate.has(selectedTransactionDate) || !selectedTransactionDate.startsWith(transactionCalendarMonth)) {
    selectedTransactionDate = datesInMonth.length ? datesInMonth[datesInMonth.length - 1] : null;
  }

  const firstDayOffset = (monthDate.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month, 0).getDate();
  const cellCount = Math.ceil((firstDayOffset + daysInMonth) / 7) * 7;
  const cells = [];
  for (let index = 0; index < cellCount; index += 1) {
    const dayNumber = index - firstDayOffset + 1;
    if (dayNumber < 1 || dayNumber > daysInMonth) {
      cells.push('<div class="dividend-calendar-day transaction-calendar-day is-outside" aria-hidden="true"></div>');
      continue;
    }

    const day = `${transactionCalendarMonth}-${String(dayNumber).padStart(2, "0")}`;
    const items = transactionEventsByDate.get(day);
    const dayNumberMarkup = `<span class="dividend-calendar-number">${dayNumber}</span>`;
    if (!items) {
      cells.push(`<div class="dividend-calendar-day transaction-calendar-day" role="gridcell">${dayNumberMarkup}</div>`);
      continue;
    }
    const countLabel = `${items.length} ${items.length === 1 ? "movimiento" : "movimientos"}`;
    cells.push(`<button type="button" class="dividend-calendar-day transaction-calendar-day has-transactions${day === selectedTransactionDate ? " is-selected" : ""}" role="gridcell" aria-pressed="${day === selectedTransactionDate}" aria-label="${esc(formatDate(day))}: ${countLabel}" data-transaction-date="${esc(day)}">${dayNumberMarkup}<span class="dividend-calendar-count">${countLabel}</span></button>`);
  }
  $("#transaction-calendar-grid").innerHTML = cells.join("");
}

function renderTransactionDayDetails(day) {
  const panel = $("#transaction-day-details");
  const items = day ? transactionEventsByDate.get(day) || [] : [];
  if (!items.length) {
    panel.innerHTML = "";
    panel.classList.add("hidden");
    return;
  }

  panel.classList.remove("hidden");
  panel.innerHTML = `<div class="dividend-day-details-heading"><strong>${esc(formatDate(day))}</strong><b>${items.length} ${items.length === 1 ? "movimiento" : "movimientos"}</b></div><ul>${items.map((item) => `<li><span>${assetLabelMarkup(item.ticker)}<small>${item.isDividend ? `Dividendo · ${esc(item.portfolio)}${item.notes ? ` · ${esc(item.notes)}` : ""}` : `${item.side === "BUY" ? "Compra" : "Venta"} · ${esc(item.portfolio)} · ${esc(item.bank || "—")} · ${number(item.quantity)} ${Number(item.quantity) === 1 ? "unidad" : "unidades"} × ${money(item.price)}`}</small></span><strong>${money(item.total)}</strong></li>`).join("")}</ul>`;
}

function moveTransactionCalendarMonth(offset) {
  const [year, month] = transactionCalendarMonth.split("-").map(Number);
  const nextMonth = new Date(year, month - 1 + offset, 1);
  transactionCalendarMonth = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, "0")}`;
  selectedTransactionDate = null;
  renderTransactionCalendarGrid();
  renderTransactionDayDetails(selectedTransactionDate);
}

function renderDividends() {
  const ticker = $("#dividend-filter-ticker").value.trim().toUpperCase();
  const portfolio = selectedPortfolioId ? String(selectedPortfolioId) : $("#dividend-filter-portfolio").value;
  const filterKey = JSON.stringify([ticker, portfolio]);
  if (filterKey !== dividendTimelineFilterKey) dividendTimelinePage = 0;
  dividendTimelineFilterKey = filterKey;
  const rows = dividends.filter((item) => item.ticker.includes(ticker) && (!portfolio || String(item.portfolio_id) === portfolio));
  filteredDividendRows = rows;
  const total = rows.reduce((sum, item) => sum + item.amount, 0);
  $("#dividend-total").textContent = money(total);
  $("#dividend-count").textContent = rows.length;
  $("#dividends-empty").classList.toggle("hidden", rows.length > 0);
  $("#dividends-empty").textContent = rows.length
    ? "No hay dividendos que coincidan con los filtros seleccionados."
    : "Todavía no has añadido dividendos.";
  $("#dividends-body").innerHTML = rows.map((item) => `
    <tr><td>${assetLabelMarkup(item.ticker)}</td><td>${esc(item.portfolio)}</td><td>${money(item.amount)}</td><td>${formatDate(item.paid_at)}</td><td>${esc(item.notes || "—")}</td></tr>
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
  const timeline = $("#dividend-timeline");
  dividendTimelinePage = renderPagedTimeline(
    timeline,
    days,
    dividendTimelinePage,
    "dividend-timeline-page",
    (day) => {
      const items = dividendEventsByDate.get(day);
      const total = items.reduce((sum, item) => sum + item.amount, 0);
      const tickers = [...new Set(items.map((item) => item.ticker))].join(", ");
      const label = items.length === 1 ? `${tickers} · ${money(total)}` : `${items.length} pagos · ${money(total)}`;
      return `<button type="button" class="timeline-event dividend-timeline-event${day === selectedDividendDate ? " is-active" : ""}" data-side="DIVIDEND" data-dividend-date="${esc(day)}" aria-label="${esc(formatDate(day))}: ${esc(label)}"><span class="timeline-point"></span>${timelineDateMarkup(day)}<span class="timeline-label">${esc(label)}${items.length === 1 ? assetNameMarkup(items[0].ticker) : ""}</span></button>`;
    },
    '<div class="dividend-timeline-empty">No hay dividendos para los filtros seleccionados.</div>',
  );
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
  panel.innerHTML = `<div class="dividend-day-details-heading"><strong>${esc(formatDate(day))}</strong><b>${money(total)}</b></div><ul>${items.map((item) => `<li><span>${assetLabelMarkup(item.ticker)}<small>${esc(item.portfolio)}${item.notes ? ` · ${esc(item.notes)}` : ""}</small></span><strong>${money(item.amount)}</strong></li>`).join("")}</ul>`;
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
      labels: tickerRows.map(([symbol]) => assetNames[symbol] || symbol),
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
  currentPage = name;
  $$(".page-section").forEach((section) => section.classList.toggle("hidden", section.id !== `page-${name}`));
  $$(".side-link").forEach((button) => button.classList.toggle(
    "active",
    button.dataset.page === name && (!selectedPortfolioId || !["overview", "transactions"].includes(name))
  ));
  renderSidebarPortfolios();
  updatePageContext();
}

function openDataForm(kind, transaction = null) {
  if (kind !== "portfolio" && overviewData.portfolios.length === 0) {
    showToast("Crea primero una cartera para registrar tus datos.", true);
    openDataForm("portfolio");
    return;
  }
  const availablePortfolios = selectedPortfolioId
    ? overviewData.portfolios.filter((portfolio) => portfolio.id === selectedPortfolioId)
    : overviewData.portfolios;
  const dividendPortfolios = availablePortfolios.filter((portfolio) => portfolio.positions.length > 0);
  if (kind === "dividend" && dividendPortfolios.length === 0) {
    showToast(
      selectedPortfolioId
        ? "Registra primero una compra en esta cartera para poder añadir dividendos."
        : "Registra primero una compra para poder añadir dividendos.",
      true
    );
    return;
  }
  const selectedDividendPortfolio = dividendPortfolios.find((portfolio) => portfolio.id === selectedPortfolioId)
    || dividendPortfolios[0];
  const formPortfolios = kind === "dividend" ? dividendPortfolios : availablePortfolios;
  const portfolioOptions = formPortfolios.map((portfolio) => `
    <option value="${portfolio.id}" ${transaction?.portfolio_id === portfolio.id || kind === "dividend" && portfolio.id === selectedDividendPortfolio.id ? "selected" : ""}>${esc(portfolio.name)}</option>
  `).join("");
  const today = new Date().toISOString().slice(0, 10);
  const form = $("#data-form");
  if (kind === "portfolio") {
    $("#form-title").textContent = "Nueva cartera";
    $("#form-description").textContent = "Organiza tus inversiones según tus objetivos.";
    form.innerHTML = `
      <label class="full-width">Nombre de la cartera<input name="name" required maxlength="80" placeholder="Ej. Mi cartera a largo plazo"></label>
      <label class="full-width">Estrategia<select name="strategy" required><option>Largo plazo</option><option>Dividendos</option><option>Fondos de acumulación</option><option>Indexada</option><option>Trading</option><option>Otra</option></select></label>
      <button class="button button-accent button-full" type="submit">Crear cartera ${uiIcon("arrow-up-right", 16)}</button>`;
  } else if (kind === "transaction") {
    $("#form-title").textContent = transaction ? "Editar movimiento" : "Añadir movimiento";
    $("#form-description").textContent = transaction
      ? "Actualiza los datos de esta operación."
      : "Registra una compra o venta para actualizar tus posiciones.";
    const bankOptions = banks.map((bank) =>
      `<option value="${esc(bank)}" ${transaction?.bank === bank ? "selected" : ""}>${esc(bank)}</option>`
    ).join("");
    form.innerHTML = `
      <label>Tipo de operación<select name="side"><option value="BUY" ${transaction?.side === "BUY" ? "selected" : ""}>Compra</option><option value="SELL" ${transaction?.side === "SELL" ? "selected" : ""}>Venta</option></select></label>
      <label>Cartera<select name="portfolio_id" required>${portfolioOptions}</select></label>
      <label>Ticker<input name="ticker" required maxlength="20" placeholder="Ej. AAPL" value="${esc(transaction?.ticker || "")}"></label>
      <label>Tipo de activo<select name="asset_type" required>${Object.entries(assetTypeNames).map(([value, name]) => `<option value="${value}" ${(assetCategories[transaction?.ticker] || "accion") === value ? "selected" : ""}>${name}</option>`).join("")}</select></label>
      <label>Banco<select name="bank" required><option value="" ${transaction?.bank ? "" : "selected"} disabled>Selecciona un banco</option>${bankOptions}</select></label>
      <label>Unidades<input name="quantity" required type="number" min="0.00000001" step="any" placeholder="10" value="${transaction ? esc(transaction.quantity) : ""}"></label>
      <label>Precio por unidad (€)<input name="price" required type="number" min="0.00000001" step="any" placeholder="185,50" value="${transaction ? esc(transaction.price) : ""}"></label>
      <label>Fecha<input name="traded_at" required type="date" value="${esc(transaction?.traded_at || today)}"></label>
      <button class="button button-accent button-full" type="submit">${transaction ? "Guardar cambios" : "Guardar movimiento"} ${uiIcon("arrow-up-right", 16)}</button>`;
  } else {
    $("#form-title").textContent = "Añadir dividendo";
    $("#form-description").textContent = "Guarda un ingreso por dividendos en tu historial.";
    form.innerHTML = `
      <label>Cartera<select name="portfolio_id" required>${portfolioOptions}</select></label>
      <label>Ticker<select name="ticker" required>${dividendTickerOptions(selectedDividendPortfolio.id)}</select></label>
      <label>Importe recibido (€)<input name="amount" required type="number" min="0.00000001" step="any" placeholder="24,50"></label>
      <label>Fecha de cobro<input name="paid_at" required type="date" value="${today}"></label>
      <label class="full-width">Notas (opcional)<input name="notes" maxlength="250" placeholder="Ej. Dividendo trimestral"></label>
      <button class="button button-accent button-full" type="submit">Guardar dividendo ${uiIcon("arrow-up-right", 16)}</button>`;
  }
  form.dataset.kind = kind;
  if (transaction) form.dataset.transactionId = String(transaction.id);
  else delete form.dataset.transactionId;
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
    await enterApp(result.email, result.theme_preference);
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
  const transactionId = form.dataset.transactionId;
  const editingTransaction = kind === "transaction" && Boolean(transactionId);
  const endpoint = kind === "portfolio"
    ? "/api/portfolios"
    : kind === "transaction"
      ? editingTransaction ? `/api/transactions/${transactionId}` : "/api/transactions"
      : "/api/dividends";
  try {
    await api(endpoint, {
      method: editingTransaction ? "PATCH" : "POST",
      body: JSON.stringify(values),
    });
    closeModals();
    await loadWorkspace();
    showToast(
      kind === "portfolio"
        ? "Cartera creada correctamente."
        : kind === "transaction"
          ? editingTransaction ? "Movimiento actualizado." : "Movimiento guardado."
          : "Dividendo guardado."
    );
  } catch (error) {
    showToast(error.message, true);
  }
});

$$("[data-auth]").forEach((button) => button.addEventListener("click", () => openAuth(button.dataset.auth)));
$$("[data-theme-toggle]").forEach((button) => button.addEventListener("click", () => {
  const preference = document.documentElement.classList.contains("dark-theme") ? "light" : "dark";
  void setThemePreference(preference);
}));
$("#profile-menu-trigger").addEventListener("click", () => {
  setProfileMenuOpen($("#profile-theme-menu").classList.contains("hidden"));
});
$("#profile-theme-select").addEventListener("change", (event) => {
  setThemePreference(event.currentTarget.value);
});
$$("[data-close]").forEach((button) => button.addEventListener("click", closeModals));
$("#composition-mode-toggle").addEventListener("click", (event) => {
  compositionMode = compositionMode === "value" ? "percentage" : "value";
  event.currentTarget.textContent = compositionMode === "percentage" ? "Ver importes" : "Ver porcentajes";
  event.currentTarget.setAttribute("aria-pressed", String(compositionMode === "percentage"));
  renderComposition();
});
$("#auth-switch").addEventListener("click", () => setAuthMode(authMode === "signup" ? "login" : "signup"));
$("#auth-modal").addEventListener("click", (event) => { if (event.target === event.currentTarget) closeModals(); });
$("#form-modal").addEventListener("click", (event) => { if (event.target === event.currentTarget) closeModals(); });
$("#confirm-modal").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) settleConfirmation(false);
});
$("#confirm-modal").addEventListener("keydown", (event) => {
  if (event.key !== "Tab") return;
  const controls = [...$("#confirm-modal").querySelectorAll("button:not(:disabled)")];
  const first = controls[0];
  const last = controls.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});
$("#confirm-cancel").addEventListener("click", () => settleConfirmation(false));
$("#confirm-accept").addEventListener("click", () => settleConfirmation(true));
$$(".side-link").forEach((button) => button.addEventListener("click", () => {
  if (button.dataset.page === "transactions") {
    if (selectedPortfolioId) selectPortfolioScope(null);
    $("#filter-portfolio").value = "";
    renderTransactions();
  }
  if (button.dataset.page === "overview" && selectedPortfolioId) {
    clearPortfolioScope();
    return;
  }
  showPage(button.dataset.page);
}));
$("#clear-portfolio-scope").addEventListener("click", clearPortfolioScope);
$("#logout").addEventListener("click", async () => {
  try { await api("/api/auth/logout", { method: "POST" }); } catch (error) { showToast(error.message, true); return; }
  assetNameRequestId += 1;
  assetNames = {};
  assetNamesLoaded = false;
  currentUser = "";
  setProfileMenuOpen(false);
  selectedPortfolioId = null;
  expandedPortfolioId = null;
  showPage("overview");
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
  const confirmed = await requestConfirmation(
    "¿Eliminar esta cartera?",
    `Se borrarán permanentemente "${portfolio.name}", sus movimientos, dividendos y posiciones.`,
    "Eliminar cartera"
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
  const confirmed = await requestConfirmation(
    "¿Eliminar esta posición?",
    `Se borrarán permanentemente ${ticker}, todas sus compras, ventas y dividendos de "${portfolio.name}".`,
    "Eliminar posición"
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

async function deleteTransaction(transactionId, ticker) {
  const confirmed = await requestConfirmation(
    "¿Borrar esta compra?",
    `Se eliminará la compra de ${ticker}. La operación se rechazará si una venta posterior necesita estas unidades.`,
    "Borrar compra"
  );
  if (!confirmed) return;
  try {
    await api(`/api/transactions/${transactionId}`, { method: "DELETE" });
    await loadWorkspace();
    if (!$("#page-positions").classList.contains("hidden")) renderPositions(ticker);
    showToast(`Compra de ${ticker} eliminada.`);
  } catch (error) {
    showToast(error.message, true);
  }
}

$("#new-transaction").addEventListener("click", () => openDataForm("transaction"));
$("#new-transaction-page").addEventListener("click", () => openDataForm("transaction"));
$("#new-transaction-positions").addEventListener("click", () => openDataForm("transaction"));
$("#new-dividend").addEventListener("click", () => openDataForm("dividend"));
$("#new-dividend-page").addEventListener("click", () => openDataForm("dividend"));
$("#new-dividend-positions").addEventListener("click", () => openDataForm("dividend"));
$("#positions-back").addEventListener("click", () => {
  showPage("overview");
  if (selectedPortfolioId) openPortfolio(selectedPortfolioId);
});
$("#portfolio-history-range").addEventListener("change", () => {
  const isCustom = $("#portfolio-history-range").value === "custom";
  $("#portfolio-history-custom-range").classList.toggle("hidden", !isCustom);
  loadHistory();
});
$("#portfolio-history-group").addEventListener("change", loadHistory);
$("#portfolio-history-from").addEventListener("change", loadHistory);
$("#portfolio-history-to").addEventListener("change", loadHistory);
$("#global-history-range").addEventListener("change", () => {
  const isCustom = $("#global-history-range").value === "custom";
  $("#global-history-custom-range").classList.toggle("hidden", !isCustom);
  loadGlobalHistory();
});
$("#global-history-group").addEventListener("change", loadGlobalHistory);
$("#global-history-from").addEventListener("change", loadGlobalHistory);
$("#global-history-to").addEventListener("change", loadGlobalHistory);
$("#position-sort").addEventListener("change", () => renderPositions());
initializeTimelineDates();
initializeGlobalHistoryDates();
initializePortfolioHistoryDates();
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
  const pageButton = event.target.closest("[data-transaction-timeline-page]");
  if (pageButton && !pageButton.disabled) {
    transactionTimelinePage = Number(pageButton.dataset.transactionTimelinePage);
    renderTransactions();
    return;
  }
  const timelineButton = event.target.closest("[data-timeline-date]");
  if (timelineButton) {
    selectedTransactionDate = timelineButton.dataset.timelineDate;
    transactionCalendarMonth = selectedTransactionDate.slice(0, 7);
    renderTransactionCalendarGrid();
    renderTransactionDayDetails(selectedTransactionDate);
    return;
  }
  if (event.target.closest("[data-show-all-timeline]")) {
    $("#timeline-range").value = "all";
    $("#timeline-custom-range").classList.add("hidden");
    renderTransactions();
  }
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
$("#transaction-calendar-prev").addEventListener("click", () => moveTransactionCalendarMonth(-1));
$("#transaction-calendar-next").addEventListener("click", () => moveTransactionCalendarMonth(1));
$("#transaction-calendar-grid").addEventListener("click", (event) => {
  const button = event.target.closest("[data-transaction-date]");
  if (!button) return;
  selectedTransactionDate = button.dataset.transactionDate;
  renderTransactionCalendarGrid();
  renderTransactionDayDetails(selectedTransactionDate);
});
$("#dividend-filter-ticker").addEventListener("input", renderDividends);
$("#dividend-filter-portfolio").addEventListener("change", renderDividends);
$("#dividend-calendar-prev").addEventListener("click", () => moveDividendCalendarMonth(-1));
$("#dividend-calendar-next").addEventListener("click", () => moveDividendCalendarMonth(1));
$("#dividend-timeline").addEventListener("click", (event) => {
  const pageButton = event.target.closest("[data-dividend-timeline-page]");
  if (pageButton && !pageButton.disabled) {
    dividendTimelinePage = Number(pageButton.dataset.dividendTimelinePage);
    renderDividendTimeline();
    return;
  }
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
  if (!$("#profile-menu").contains(event.target)) setProfileMenuOpen(false);
  const editTransactionButton = event.target.closest("[data-edit-transaction]");
  if (editTransactionButton) {
    const transaction = transactions.find(
      (item) => item.id === Number(editTransactionButton.dataset.editTransaction)
    );
    if (transaction) openDataForm("transaction", transaction);
    return;
  }
  const deleteTransactionButton = event.target.closest("[data-delete-transaction]");
  if (deleteTransactionButton) {
    deleteTransaction(
      Number(deleteTransactionButton.dataset.deleteTransaction),
      deleteTransactionButton.dataset.transactionTicker
    );
    return;
  }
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
    if (selectedPortfolioId === portfolioId) {
      expandedPortfolioId = expandedPortfolioId === portfolioId ? null : portfolioId;
      renderSidebarPortfolios();
    } else {
      selectPortfolioScope(portfolioId);
    }
    showPage("overview");
    return;
  }
  const positionsLink = event.target.closest("[data-open-positions]");
  if (positionsLink) {
    selectPortfolioScope(Number(positionsLink.dataset.openPositions));
    showPage("positions");
    renderPositions(positionsLink.dataset.positionTicker || "");
    return;
  }
  const portfolioTransactionsLink = event.target.closest("[data-open-portfolio-transactions]");
  if (portfolioTransactionsLink) {
    selectPortfolioScope(Number(portfolioTransactionsLink.dataset.openPortfolioTransactions));
    showPage("transactions");
    renderTransactions();
    return;
  }
  const portfolioSummaryLink = event.target.closest("[data-open-portfolio-summary]");
  if (portfolioSummaryLink) {
    selectPortfolioScope(Number(portfolioSummaryLink.dataset.openPortfolioSummary));
    showPage("overview");
    return;
  }
  const portfolio = event.target.closest("[data-open-portfolio]");
  if (portfolio) {
    showPage("overview");
    openPortfolio(portfolio.dataset.openPortfolio);
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  closeModals();
  if (!$("#profile-theme-menu").classList.contains("hidden")) setProfileMenuOpen(false, true);
});

initializeTheme();
api("/api/auth/me")
  .then((user) => enterApp(user.email, user.theme_preference))
  .catch((error) => {
    setWorkspaceLoading(false);
    $("#landing").classList.remove("hidden");
    $("#app-shell").classList.add("hidden");
    if (error.status !== 401) showToast(error.message, true);
  });

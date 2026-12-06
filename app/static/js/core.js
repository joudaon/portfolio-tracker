const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const uiIcon = (name, size = 18, className = "") =>
  `<svg class="ui-icon${className ? ` ${className}` : ""}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-${name}"></use></svg>`;
const palette = ["#9dc966", "#8075bf", "#e7ae6a", "#69a9a0", "#d27d6b", "#86a5d6", "#b4a1bf", "#d3ca70"];
const assetTypeNames = { accion: "Acción", etf: "ETF", fondo: "Fondo", alternativo: "Alternativo" };
const banks = ["BBVA", "Cobas", "DEGIRO", "Indexa Capital", "ING", "Interactive Brokers", "Kutxabank", "MyInvestor", "Revolut", "Trade Republic"];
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

function dividendActionsMarkup(dividend) {
  return `<div class="position-purchase-actions">
    <button type="button" class="position-edit-link" data-edit-dividend="${dividend.id}" aria-label="Editar dividendo de ${esc(dividend.ticker)}" title="Editar dividendo">${uiIcon("pencil", 14)}</button>
    <button type="button" class="position-delete-link" data-delete-dividend="${dividend.id}" data-dividend-ticker="${esc(dividend.ticker)}" aria-label="Borrar dividendo de ${esc(dividend.ticker)}">${uiIcon("trash", 13, "leading-icon")}Borrar</button>
  </div>`;
}

function transactionActionsMarkup(transaction) {
  const isTransfer = transaction.side === "MOVE";
  const operation = isTransfer ? "traspaso" : transaction.side === "SELL" ? "venta" : "compra";
  return `<div class="position-purchase-actions">
    ${isTransfer ? "" : `<button type="button" class="position-edit-link" data-edit-transaction="${transaction.id}" aria-label="Editar ${operation} de ${esc(transaction.ticker)}" title="Editar ${operation}">${uiIcon("pencil", 14)}</button>`}
    <button type="button" class="position-delete-link" data-delete-transaction="${transaction.id}" data-transaction-ticker="${esc(transaction.ticker)}" aria-label="Borrar ${operation} de ${esc(transaction.ticker)}">${uiIcon("trash", 13, "leading-icon")}Borrar</button>
  </div>`;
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
  $("#password-modal").classList.add("hidden");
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

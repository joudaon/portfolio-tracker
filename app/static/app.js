const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const palette = ["#9dc966", "#8075bf", "#e7ae6a", "#69a9a0", "#d27d6b", "#86a5d6", "#b4a1bf", "#d3ca70"];
let authMode = "signup";
let currentUser = "";
let overviewData = { portfolios: [], assets: [], strategies: [], total_value: 0 };
let transactions = [];
let dividends = [];
let compositionChart;
let historyChart;
let selectedPortfolioId = null;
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

function renderOverview() {
  $("#total-value").textContent = money(overviewData.total_value);
  $("#donut-total").textContent = money(overviewData.total_value);
  $("#portfolio-count").textContent = overviewData.portfolios.length;
  const positions = overviewData.portfolios.flatMap((portfolio) => portfolio.positions);
  $("#asset-count").textContent = positions.length;
  $("#strategy-count").textContent = new Set(overviewData.portfolios.map((portfolio) => portfolio.strategy)).size;
  $("#empty-portfolios").classList.toggle("hidden", overviewData.portfolios.length > 0);
  $("#portfolio-list").classList.toggle("hidden", overviewData.portfolios.length === 0);
  $("#sidebar-portfolios").innerHTML = overviewData.portfolios.map((portfolio) => `
    <button class="portfolio-nav" data-open-portfolio="${portfolio.id}"><i></i>${esc(portfolio.name)}</button>
  `).join("");
  $("#portfolio-list").innerHTML = overviewData.portfolios.map((portfolio) => `
    <div class="portfolio-card-row">
      <div class="portfolio-card-name"><span class="portfolio-symbol">${esc(portfolio.name.slice(0, 1).toUpperCase())}</span><span><b>${esc(portfolio.name)}</b><small>${esc(portfolio.strategy)} · ${portfolio.positions.length} activos</small></span></div>
      <span class="portfolio-amount">${money(portfolio.value)}</span>
      <button class="portfolio-arrow" data-open-portfolio="${portfolio.id}" aria-label="Ver cartera ${esc(portfolio.name)}">→</button>
    </div>
  `).join("");
  const missing = overviewData.quotes_unavailable || [];
  $("#quote-warning").classList.toggle("hidden", missing.length === 0);
  $("#quote-warning").textContent = missing.length
    ? `No se pudieron consultar cotizaciones en este momento para: ${missing.join(", ")}. Sus posiciones siguen guardadas.`
    : "";
  renderComposition();
  if (selectedPortfolioId && !overviewData.portfolios.some((item) => item.id === selectedPortfolioId)) {
    $("#selected-portfolio").classList.add("hidden");
    selectedPortfolioId = null;
  }
  if (selectedPortfolioId) openPortfolio(selectedPortfolioId);
}

function renderComposition() {
  const type = $("#composition-type").value;
  const rows = overviewData[type] || [];
  const colors = rows.map((_, index) => palette[index % palette.length]);
  const legend = $("#composition-legend");
  legend.innerHTML = rows.length ? rows.slice(0, 6).map((row, index) => `
    <div class="legend-row"><i class="legend-dot" style="background:${colors[index]}"></i><span>${esc(row.name)}</span><b>${money(row.value)}</b></div>
  `).join("") : `<div class="empty-state">Añade activos para ver la distribución de tu cartera.</div>`;
  if (typeof Chart === "undefined") return;
  if (compositionChart) compositionChart.destroy();
  compositionChart = new Chart($("#composition-chart"), {
    type: "doughnut",
    data: {
      labels: rows.map((row) => row.name),
      datasets: [{ data: rows.map((row) => row.value), backgroundColor: colors, borderWidth: 0, hoverOffset: 4 }],
    },
    options: { cutout: "76%", plugins: { legend: { display: false }, tooltip: { callbacks: { label: (context) => `${context.label}: ${money(context.raw)}` } } } },
  });
}

async function openPortfolio(id) {
  selectedPortfolioId = Number(id);
  const portfolio = overviewData.portfolios.find((item) => item.id === selectedPortfolioId);
  if (!portfolio) return;
  $("#selected-portfolio").classList.remove("hidden");
  $("#selected-title").textContent = portfolio.name;
  $("#selected-strategy").textContent = `Estrategia · ${portfolio.strategy}`;
  $("#selected-value").textContent = money(portfolio.value);
  $("#position-list").innerHTML = portfolio.positions.length ? portfolio.positions.map((position) => {
    const change = position.change_percent;
    const changeClass = change === null ? "" : change >= 0 ? "change-up" : "change-down";
    return `<div class="position-row"><span>${esc(position.ticker)}<small>${number(position.quantity)} unidades · coste medio ${money(position.average_cost)}</small></span><b>${money(position.market_value)}</b><span class="${changeClass}">${change === null ? "—" : `${change >= 0 ? "+" : ""}${number(change, 2)}%`}</span></div>`;
  }).join("") : `<div class="empty-state">Aún no hay posiciones en esta cartera.</div>`;
  await loadHistory();
}

async function loadHistory() {
  if (!selectedPortfolioId) return;
  try {
    const { points } = await api(`/api/portfolios/${selectedPortfolioId}/history?days=${$("#history-days").value}`);
    if (typeof Chart === "undefined") return;
    if (historyChart) historyChart.destroy();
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
    if (points.length === 0) showToast("No hay suficientes datos históricos para esta cartera.");
  } catch (error) {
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
}

function renderDividends() {
  const ticker = $("#dividend-filter-ticker").value.trim().toUpperCase();
  const portfolio = $("#dividend-filter-portfolio").value;
  const rows = dividends.filter((item) => item.ticker.includes(ticker) && (!portfolio || String(item.portfolio_id) === portfolio));
  const total = dividends.reduce((sum, item) => sum + item.amount, 0);
  $("#dividend-total").textContent = money(total);
  $("#dividend-count").textContent = dividends.length;
  $("#dividends-empty").classList.toggle("hidden", rows.length > 0);
  $("#dividends-body").innerHTML = rows.map((item) => `
    <tr><td>${esc(item.ticker)}</td><td>${esc(item.portfolio)}</td><td>${money(item.amount)}</td><td>${formatDate(item.paid_at)}</td><td>${esc(item.notes || "—")}</td></tr>
  `).join("");
}

function formatDate(value) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" });
}

function showPage(name) {
  $$(".page-section").forEach((section) => section.classList.toggle("hidden", section.id !== `page-${name}`));
  $$(".side-link").forEach((button) => button.classList.toggle("active", button.dataset.page === name));
  $("#page-title").textContent = { overview: "Resumen", transactions: "Movimientos", dividends: "Dividendos" }[name];
}

function openDataForm(kind) {
  if (kind !== "portfolio" && overviewData.portfolios.length === 0) {
    showToast("Crea primero una cartera para registrar tus datos.", true);
    openDataForm("portfolio");
    return;
  }
  const portfolioOptions = overviewData.portfolios.map((portfolio) => `<option value="${portfolio.id}">${esc(portfolio.name)}</option>`).join("");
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
      <label>Unidades<input name="quantity" required type="number" min="0.00000001" step="any" placeholder="10"></label>
      <label>Precio por unidad (€)<input name="price" required type="number" min="0.00000001" step="any" placeholder="185,50"></label>
      <label>Fecha<input name="traded_at" required type="date" value="${today}"></label>
      <button class="button button-accent button-full" type="submit">Guardar movimiento <span>↗</span></button>`;
  } else {
    $("#form-title").textContent = "Añadir dividendo";
    $("#form-description").textContent = "Guarda un ingreso por dividendos en tu historial.";
    form.innerHTML = `
      <label>Cartera<select name="portfolio_id" required>${portfolioOptions}</select></label>
      <label>Ticker<input name="ticker" required maxlength="20" placeholder="Ej. KO"></label>
      <label>Importe recibido (€)<input name="amount" required type="number" min="0.00000001" step="any" placeholder="24,50"></label>
      <label>Fecha de cobro<input name="paid_at" required type="date" value="${today}"></label>
      <label class="full-width">Notas (opcional)<input name="notes" maxlength="250" placeholder="Ej. Dividendo trimestral"></label>
      <button class="button button-accent button-full" type="submit">Guardar dividendo <span>↗</span></button>`;
  }
  form.dataset.kind = kind;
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
$("#new-transaction").addEventListener("click", () => openDataForm("transaction"));
$("#new-transaction-page").addEventListener("click", () => openDataForm("transaction"));
$("#new-dividend").addEventListener("click", () => openDataForm("dividend"));
$("#composition-type").addEventListener("change", renderComposition);
$("#history-days").addEventListener("change", loadHistory);
$("#filter-ticker").addEventListener("input", renderTransactions);
$("#filter-portfolio").addEventListener("change", renderTransactions);
$("#filter-side").addEventListener("change", renderTransactions);
$("#dividend-filter-ticker").addEventListener("input", renderDividends);
$("#dividend-filter-portfolio").addEventListener("change", renderDividends);
document.addEventListener("click", (event) => {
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

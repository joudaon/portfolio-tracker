function showPage(name) {
  hideTimelineTooltip();
  currentPage = name;
  $$(".page-section").forEach((section) => section.classList.toggle("hidden", section.id !== `page-${name}`));
  $$(".side-link").forEach((button) => button.classList.toggle(
    "active",
    button.dataset.page === name && (!selectedPortfolioId || !["overview", "transactions"].includes(name))
  ));
  renderSidebarPortfolios();
  updatePageContext();
}

const customBankValue = "__other_bank__";
const customStrategyValue = "__other_strategy__";

function configureCustomInput(selectName, fieldSelector, inputName, customValue) {
  const form = $("#data-form");
  const select = form.querySelector(`[name="${selectName}"]`);
  const field = form.querySelector(fieldSelector);
  const input = field.querySelector(`[name="${inputName}"]`);
  const updateVisibility = () => {
    const isCustom = select.value === customValue;
    field.classList.toggle("hidden", !isCustom);
    input.disabled = !isCustom;
    input.required = isCustom;
  };
  select.addEventListener("change", updateVisibility);
  updateVisibility();
}

function bankFieldMarkup(selectedBank = "") {
  const isCustom = selectedBank && !banks.includes(selectedBank);
  const selectedValue = isCustom ? customBankValue : selectedBank;
  const bankOptions = banks.map((bank) =>
    `<option value="${esc(bank)}" ${selectedValue === bank ? "selected" : ""}>${esc(bank)}</option>`
  ).join("");
  return `
    <label>Banco<select name="bank" required>
      <option value="" ${selectedValue ? "" : "selected"} disabled>Selecciona un banco</option>
      ${bankOptions}
      <option value="${customBankValue}" ${isCustom ? "selected" : ""}>Otros</option>
    </select></label>
    <label class="full-width${isCustom ? "" : " hidden"}" data-custom-bank-field>Nombre del banco
      <input name="custom_bank" maxlength="50" placeholder="Escribe el nombre del banco" value="${isCustom ? esc(selectedBank) : ""}" ${isCustom ? "required" : "disabled"}>
    </label>`;
}

function fundTransferSourceOptions(portfolioId, selectedTicker = "") {
  const portfolio = overviewData.portfolios.find((item) => item.id === Number(portfolioId));
  const funds = (portfolio?.positions || []).filter((position) => position.asset_type === "fondo");
  return funds.map((position) =>
    `<option value="${esc(position.ticker)}" ${selectedTicker === position.ticker ? "selected" : ""}>${esc(position.ticker)} · ${number(position.quantity)} disponibles</option>`
  ).join("");
}

function openDataForm(kind, transaction = null, dividend = null) {
  if (kind !== "portfolio" && overviewData.portfolios.length === 0) {
    showToast("Crea primero una cartera para registrar tus datos.", true);
    openDataForm("portfolio");
    return;
  }
  const editingDividend = kind === "dividend" && Boolean(dividend);
  const availablePortfolios = selectedPortfolioId
    ? overviewData.portfolios.filter((portfolio) => portfolio.id === selectedPortfolioId)
    : overviewData.portfolios;
  const transferPortfolios = availablePortfolios.filter((portfolio) =>
    portfolio.positions.some((position) => position.asset_type === "fondo")
  );
  if (kind === "transfer" && transferPortfolios.length === 0) {
    showToast("Necesitas una posición abierta clasificada como fondo para iniciar un traspaso.", true);
    return;
  }
  const dividendPortfolios = availablePortfolios.filter((portfolio) =>
    portfolio.positions.length > 0 || editingDividend && portfolio.id === dividend.portfolio_id
  );
  if (kind === "dividend" && !editingDividend && dividendPortfolios.length === 0) {
    showToast(
      selectedPortfolioId
        ? "Registra primero una compra en esta cartera para poder añadir dividendos."
        : "Registra primero una compra para poder añadir dividendos.",
      true
    );
    return;
  }
  const selectedDividendPortfolio = dividendPortfolios.find((portfolio) => portfolio.id === dividend?.portfolio_id)
    || dividendPortfolios.find((portfolio) => portfolio.id === selectedPortfolioId)
    || dividendPortfolios[0];
  const formPortfolios = kind === "dividend"
    ? dividendPortfolios
    : kind === "transfer" ? transferPortfolios : availablePortfolios;
  const portfolioOptions = formPortfolios.map((portfolio) => `
    <option value="${portfolio.id}" ${transaction?.portfolio_id === portfolio.id || dividend?.portfolio_id === portfolio.id || kind === "dividend" && !dividend && portfolio.id === selectedDividendPortfolio.id ? "selected" : ""}>${esc(portfolio.name)}</option>
  `).join("");
  const today = new Date().toISOString().slice(0, 10);
  const form = $("#data-form");
  if (kind === "portfolio") {
    $("#form-title").textContent = "Nueva cartera";
    $("#form-description").textContent = "Organiza tus inversiones según tus objetivos.";
    form.innerHTML = `
      <label class="full-width">Nombre de la cartera<input name="name" required maxlength="80" placeholder="Ej. Mi cartera a largo plazo"></label>
      <label class="full-width">Estrategia<select name="strategy" required><option value="Largo plazo">Largo plazo</option><option value="Dividendos">Dividendos</option><option value="Fondos de acumulación">Fondos de acumulación</option><option value="Indexada">Indexada</option><option value="Trading">Trading</option><option value="${customStrategyValue}">Otra (especificar)</option></select></label>
      <label class="full-width hidden" data-custom-strategy-field>Nombre de la estrategia<input name="custom_strategy" maxlength="80" placeholder="Escribe tu estrategia" disabled></label>
      <button class="button button-accent button-full" type="submit">Crear cartera ${uiIcon("arrow-up-right", 16)}</button>`;
  } else if (kind === "transaction") {
    $("#form-title").textContent = transaction ? "Editar movimiento" : "Añadir movimiento";
    $("#form-description").textContent = transaction
      ? "Actualiza los datos de esta operación."
      : "Registra una compra o venta para actualizar tus posiciones.";
    form.innerHTML = `
      <label>Tipo de operación<select name="side"><option value="BUY" ${transaction?.side === "BUY" ? "selected" : ""}>Compra</option><option value="SELL" ${transaction?.side === "SELL" ? "selected" : ""}>Venta</option></select></label>
      <label>Cartera<select name="portfolio_id" required>${portfolioOptions}</select></label>
      <label>Ticker<input name="ticker" required maxlength="20" placeholder="Ej. AAPL" value="${esc(transaction?.ticker || "")}"></label>
      <label>Tipo de activo<select name="asset_type" required>${Object.entries(assetTypeNames).map(([value, name]) => `<option value="${value}" ${(assetCategories[transaction?.ticker] || "accion") === value ? "selected" : ""}>${name}</option>`).join("")}</select></label>
      ${bankFieldMarkup(transaction?.bank)}
      <label>Unidades<input name="quantity" required type="number" min="0.00000001" step="any" placeholder="10" value="${transaction ? esc(transaction.quantity) : ""}"></label>
      <label>Precio por unidad (€)<input name="price" required type="number" min="0.00000001" step="any" placeholder="185,50" value="${transaction ? esc(transaction.price) : ""}"></label>
      <label>Fecha<input name="traded_at" required type="date" value="${esc(transaction?.traded_at || today)}"></label>
      <button class="button button-accent button-full" type="submit">${transaction ? "Guardar cambios" : "Guardar movimiento"} ${uiIcon("arrow-up-right", 16)}</button>`;
  } else if (kind === "transfer") {
    const defaultPortfolio = transferPortfolios.find((portfolio) => portfolio.id === selectedPortfolioId)
      || transferPortfolios[0];
    form.innerHTML = `
      <label>Cartera<select name="portfolio_id" required>${portfolioOptions}</select></label>
      <label>Fondo de origen<select name="source_ticker" required>${fundTransferSourceOptions(defaultPortfolio.id)}</select></label>
      <label>Fondo de destino<input name="target_ticker" required maxlength="20" pattern="[A-Za-z0-9.^=-]{1,20}" placeholder="Ej. ES0123456789"></label>
      <label>Participaciones traspasadas<input name="source_quantity" required type="number" min="0.00000001" step="any" placeholder="10"></label>
      <label>Participaciones recibidas<input name="target_quantity" required type="number" min="0.00000001" step="any" placeholder="9,5"></label>
      <label>Importe traspasado (€)<input name="transfer_value" required type="number" min="0.00000001" step="any" placeholder="1.250,00"></label>
      <label>Fecha del traspaso<input name="traded_at" required type="date" value="${today}"></label>
      <p class="form-help full-width">No se registra como una venta. El importe y las participaciones permiten calcular la rentabilidad del fondo de destino y conservar el coste original del fondo de origen.</p>
      <button class="button button-accent button-full" type="submit">Guardar traspaso ${uiIcon("arrow-up-right", 16)}</button>`;
  } else {
    $("#form-title").textContent = editingDividend ? "Editar dividendo" : "Añadir dividendo";
    $("#form-description").textContent = editingDividend
      ? "Corrige los datos de este ingreso en tu historial."
      : "Guarda un ingreso por dividendos en tu historial.";
    form.innerHTML = `
      <label>Cartera<select name="portfolio_id" required>${portfolioOptions}</select></label>
      <label>Ticker<select name="ticker" required>${dividendTickerOptions(selectedDividendPortfolio.id, dividend?.ticker || "")}</select></label>
      ${bankFieldMarkup(dividend?.bank || "")}
      <label>Importe recibido (€)<input name="amount" required type="number" min="0.00000001" step="any" placeholder="24,50" value="${dividend ? esc(dividend.amount) : ""}"></label>
      <label>Fecha de cobro<input name="paid_at" required type="date" value="${esc(dividend?.paid_at || today)}"></label>
      <label class="full-width">Notas (opcional)<input name="notes" maxlength="250" placeholder="Ej. Dividendo trimestral" value="${esc(dividend?.notes || "")}"></label>
      <button class="button button-accent button-full" type="submit">${editingDividend ? "Guardar cambios" : "Guardar dividendo"} ${uiIcon("arrow-up-right", 16)}</button>`;
  }
  form.dataset.kind = kind;
  if (transaction) form.dataset.transactionId = String(transaction.id);
  else delete form.dataset.transactionId;
  if (editingDividend) form.dataset.dividendId = String(dividend.id);
  else delete form.dataset.dividendId;
  if (kind === "portfolio") {
    configureCustomInput("strategy", "[data-custom-strategy-field]", "custom_strategy", customStrategyValue);
  } else if (kind === "transaction" || kind === "dividend") {
    configureCustomInput("bank", "[data-custom-bank-field]", "custom_bank", customBankValue);
  }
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
  if (kind === "transfer") {
    form.querySelector('[name="portfolio_id"]').addEventListener("change", (event) => {
      form.querySelector('[name="source_ticker"]').innerHTML = fundTransferSourceOptions(event.target.value);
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
  const dividendId = form.dataset.dividendId;
  if (kind === "portfolio" && values.strategy === customStrategyValue) {
    values.strategy = String(values.custom_strategy || "").trim();
  }
  if ((kind === "transaction" || kind === "dividend") && values.bank === customBankValue) {
    values.bank = String(values.custom_bank || "").trim();
  }
  delete values.custom_strategy;
  delete values.custom_bank;
  const editingTransaction = kind === "transaction" && Boolean(transactionId);
  const editingDividend = kind === "dividend" && Boolean(dividendId);
  const endpoint = kind === "portfolio"
    ? "/api/portfolios"
    : kind === "transaction"
      ? editingTransaction ? `/api/transactions/${transactionId}` : "/api/transactions"
      : kind === "transfer"
        ? "/api/fund-transfers"
        : editingDividend ? `/api/dividends/${dividendId}` : "/api/dividends";
  try {
    await api(endpoint, {
      method: editingTransaction || editingDividend ? "PATCH" : "POST",
      body: JSON.stringify(values),
    });
    closeModals();
    await loadWorkspace();
    if (currentPage === "positions") renderPositions();
    showToast(
      kind === "portfolio"
        ? "Cartera creada correctamente."
        : kind === "transaction"
          ? editingTransaction ? "Movimiento actualizado." : "Movimiento guardado."
          : kind === "transfer"
            ? "Traspaso de fondo guardado."
          : editingDividend ? "Dividendo actualizado." : "Dividendo guardado."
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
$("#change-password-button").addEventListener("click", () => {
  setProfileMenuOpen(false);
  $("#password-form").reset();
  $("#password-modal").classList.remove("hidden");
  $("#password-form").elements.current_password.focus();
});
$("#password-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  if (values.new_password !== values.confirm_password) {
    showToast("Las nuevas contraseñas no coinciden.", true);
    form.elements.confirm_password.focus();
    return;
  }
  const button = $("#password-submit");
  button.disabled = true;
  try {
    await api("/api/auth/password", {
      method: "PATCH",
      body: JSON.stringify({
        current_password: values.current_password,
        new_password: values.new_password,
      }),
    });
    form.reset();
    closeModals();
    showToast("Contraseña actualizada correctamente.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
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
$("#password-modal").addEventListener("click", (event) => { if (event.target === event.currentTarget) closeModals(); });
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
$("#howto-create-portfolio").addEventListener("click", () => openDataForm("portfolio"));
$$("[data-howto-create-portfolio]").forEach((button) => {
  button.addEventListener("click", () => openDataForm("portfolio"));
});
$("#howto-add-transaction").addEventListener("click", () => openDataForm("transaction"));
$$("[data-howto-add-transaction]").forEach((button) => {
  button.addEventListener("click", () => openDataForm("transaction"));
});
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
    `Se borrarán permanentemente ${ticker}, todas sus compras, ventas y dividendos de "${portfolio.name}". Si tiene traspasos vinculados, tendrás que borrarlos primero.`,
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
  const transaction = transactions.find((item) => item.id === transactionId);
  if (!transaction) return;
  const isTransfer = transaction.side === "MOVE";
  const operation = isTransfer ? "traspaso" : transaction.side === "SELL" ? "venta" : "compra";
  const deletionDescription = isTransfer
    ? `Se eliminará el traspaso de ${transaction.ticker} a ${transaction.target_ticker}. Se conservará solo si el resto de movimientos sigue siendo válido.`
    : transaction.side === "SELL"
      ? `Se eliminará la venta de ${ticker}.`
      : `Se eliminará la compra de ${ticker}. La operación se rechazará si una venta posterior necesita estas unidades.`;
  const confirmed = await requestConfirmation(
    `¿Borrar esta ${operation}?`,
    deletionDescription,
    `Borrar ${operation}`
  );
  if (!confirmed) return;
  try {
    await api(`/api/transactions/${transactionId}`, { method: "DELETE" });
    await loadWorkspace();
    if (!$("#page-positions").classList.contains("hidden")) renderPositions(ticker);
    showToast(`${operation[0].toUpperCase()}${operation.slice(1)} de ${ticker} eliminada.`);
  } catch (error) {
    showToast(error.message, true);
  }
}

async function deleteDividend(dividendId, ticker) {
  const dividend = dividends.find((item) => item.id === dividendId);
  if (!dividend) return;
  const confirmed = await requestConfirmation(
    "¿Borrar este dividendo?",
    `Se eliminará el abono de ${money(dividend.amount)} de ${ticker} registrado el ${formatDate(dividend.paid_at)}.`,
    "Borrar dividendo"
  );
  if (!confirmed) return;
  try {
    await api(`/api/dividends/${dividendId}`, { method: "DELETE" });
    await loadWorkspace();
    if (!$("#page-positions").classList.contains("hidden")) renderPositions(ticker);
    showToast(`Dividendo de ${ticker} eliminado.`);
  } catch (error) {
    showToast(error.message, true);
  }
}

$("#new-transaction").addEventListener("click", () => openDataForm("transaction"));
$("#new-transaction-page").addEventListener("click", () => openDataForm("transaction"));
$("#new-transaction-positions").addEventListener("click", () => openDataForm("transaction"));
$("#new-fund-transfer-page").addEventListener("click", () => openDataForm("transfer"));
$("#new-fund-transfer-positions").addEventListener("click", () => openDataForm("transfer"));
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
function bindCalendarDayTooltip(grid, selector, getItems) {
  const showTooltip = (event) => {
    const button = event.target.closest(selector);
    if (!button || !grid.contains(button)) return;
    const items = getItems(button);
    if (items?.length) showTimelineTooltip(items, button);
  };
  grid.addEventListener("pointerover", (event) => {
    const button = event.target.closest(selector);
    if (button && !button.contains(event.relatedTarget)) showTooltip(event);
  });
  grid.addEventListener("pointerout", (event) => {
    const button = event.target.closest(selector);
    if (button && !button.contains(event.relatedTarget)) hideTimelineTooltip();
  });
  grid.addEventListener("focusin", showTooltip);
  grid.addEventListener("focusout", (event) => {
    if (!grid.contains(event.relatedTarget)) hideTimelineTooltip();
  });
}
bindCalendarDayTooltip(
  $("#transaction-calendar-grid"),
  "[data-transaction-date]",
  (button) => transactionEventsByDate.get(button.dataset.transactionDate)
);
bindCalendarDayTooltip(
  $("#dividend-calendar-grid"),
  "[data-dividend-date]",
  (button) => (dividendEventsByDate.get(button.dataset.dividendDate) || []).map((item) => ({
    ...item,
    traded_at: item.paid_at.slice(0, 10),
    total: item.amount,
    side: "DIVIDEND",
    isDividend: true,
  }))
);
$("#filter-ticker").addEventListener("input", renderTransactions);
$("#filter-portfolio").addEventListener("change", renderTransactions);
$("#filter-side").addEventListener("change", renderTransactions);
$("#export-movements-csv").addEventListener("click", () => exportMovementRows("csv"));
$("#export-movements-html").addEventListener("click", () => exportMovementRows("html"));
$("#export-movements-pdf").addEventListener("click", () => exportMovementRows("pdf"));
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

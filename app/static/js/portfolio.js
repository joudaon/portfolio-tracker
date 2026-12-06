function renderWorkspace() {
  if (selectedPortfolioId && !overviewData.portfolios.some((item) => item.id === selectedPortfolioId)) {
    selectedPortfolioId = null;
    expandedPortfolioId = null;
    $("#filter-portfolio").value = "";
    $("#dividend-filter-portfolio").value = "";
  }
  populatePortfolioFilters();
  populateAnalysisTickers();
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

let compositionTooltipElement;

function hideCompositionTooltip() {
  compositionTooltipElement?.classList.add("hidden");
}

function showCompositionTooltip({ chart, tooltip }) {
  if (tooltip.opacity === 0 || !tooltip.dataPoints?.length) {
    hideCompositionTooltip();
    return;
  }

  if (!compositionTooltipElement) {
    compositionTooltipElement = document.createElement("div");
    compositionTooltipElement.className = "composition-tooltip hidden";
    document.body.append(compositionTooltipElement);
  }

  const point = tooltip.dataPoints[0];
  const marker = document.createElement("i");
  marker.className = "composition-tooltip-marker";
  marker.style.backgroundColor = point.element.options.backgroundColor;
  const label = document.createElement("span");
  label.textContent = tooltip.body.flatMap((item) => item.lines).join(" ");
  compositionTooltipElement.replaceChildren(marker, label);
  compositionTooltipElement.classList.remove("hidden");

  const canvasBounds = chart.canvas.getBoundingClientRect();
  const tooltipBounds = compositionTooltipElement.getBoundingClientRect();
  const margin = 12;
  const anchorX = canvasBounds.left + tooltip.caretX;
  const anchorY = canvasBounds.top + tooltip.caretY;
  const left = Math.max(
    margin,
    Math.min(anchorX - tooltipBounds.width / 2, window.innerWidth - tooltipBounds.width - margin)
  );
  const preferredTop = anchorY - tooltipBounds.height - margin;
  const top = preferredTop >= margin
    ? preferredTop
    : Math.min(anchorY + margin, window.innerHeight - tooltipBounds.height - margin);
  compositionTooltipElement.style.left = `${left}px`;
  compositionTooltipElement.style.top = `${Math.max(margin, top)}px`;
}

function renderCompositionDonut(canvasSelector, legendSelector, totalSelector, rows, labelFor, portfolio, emptyMessage) {
  hideCompositionTooltip();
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
          enabled: false,
          external: showCompositionTooltip,
          title: () => [],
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
  const titles = { overview: "Resumen", transactions: "Movimientos", dividends: "Dividendos", positions: "Posiciones", analysis: "Análisis", howto: "Guía de uso" };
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
  $("#positions-count").textContent = `${portfolio.positions.length} posiciones abiertas · despliega cada activo para ver sus compras y traspasos.`;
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
    const positionTransactions = transactions.filter(
      (item) => item.portfolio_id === portfolio.id
        && (item.ticker === position.ticker || item.target_ticker === position.ticker)
    );
    const purchases = openPurchaseLots(portfolio.id, position.ticker);
    const saleCount = positionTransactions.filter((item) => item.side === "SELL").length;
    const transferCount = positionTransactions.filter((item) => item.side === "MOVE").length;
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
    const cumulativeGain = position.cumulative_gain;
    const cumulativeGainPercent = position.cumulative_gain_percent;
    const positionInvested = position.quantity * position.average_cost;
    const totalReturnWithDividends = positionGain == null
      ? null
      : positionGain + dividendTotal;
    const totalReturnWithDividendsPercent = totalReturnWithDividends == null || positionInvested <= 0
      ? null
      : totalReturnWithDividends / positionInvested * 100;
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
          <td>${transaction.isTransfer ? `Traspaso desde ${esc(transaction.transferSource)}` : esc(transaction.bank || "—")}</td>
          <td>${number(transaction.quantity)}</td>
          <td>${openQuantity > 0 ? number(openQuantity) : '<span class="position-lot-closed">Sin unidades</span>'}</td>
          <td>${money(transaction.price)}</td>
          <td>${money(position.price)}</td>
          <td>${money(currentValue)}</td>
          <td><span class="${trendClass(gain)}">${signedMoney(gain)}<small>${signedPercent(gainPercent)}</small></span></td>
          <td class="position-purchase-actions">
            ${transaction.isTransfer ? "" : `<button type="button" class="position-edit-link" data-edit-transaction="${transaction.id}" aria-label="Editar compra de ${esc(position.ticker)}" title="Editar compra">${uiIcon("pencil", 14)}</button>`}
            <button type="button" class="position-delete-link" data-delete-transaction="${transaction.id}" data-transaction-ticker="${esc(position.ticker)}" aria-label="Borrar ${transaction.isTransfer ? "traspaso" : "compra"} de ${esc(position.ticker)}">${uiIcon("trash", 13, "leading-icon")}Borrar</button>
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
        ${position.has_transfer_origin ? `<span class="position-history-metric position-return-metric"><small>RENTABILIDAD TOTAL DESDE EL ORIGEN</small><b class="${trendClass(cumulativeGain)}">${signedMoney(cumulativeGain)}</b><small class="${trendClass(cumulativeGainPercent)}">${signedPercent(cumulativeGainPercent)}</small></span>` : ""}
        <span class="position-history-metric position-dividend-metric"><small>DIVIDENDOS ACUMULADOS</small><b>${money(dividendTotal)}</b><span class="position-dividend-return"><small>REVALORIZACIÓN CON DIVIDENDOS</small><b class="${trendClass(totalReturnWithDividends)}">${signedMoney(totalReturnWithDividends)}</b><small class="${trendClass(totalReturnWithDividendsPercent)}">${signedPercent(totalReturnWithDividendsPercent)}</small></span></span>
        <span class="position-history-toggle"><span class="position-history-toggle-copy"><b>${purchases.length} ${purchases.length === 1 ? "entrada" : "entradas"}</b><small>${positionDividends.length} ${positionDividends.length === 1 ? "dividendo" : "dividendos"} · ${saleCount} ${saleCount === 1 ? "venta" : "ventas"} · ${transferCount} ${transferCount === 1 ? "traspaso" : "traspasos"}</small></span>${uiIcon("chevron-down", 14)}</span>
      </summary>
      <div class="position-purchases">
        <div class="position-purchases-heading"><b>Compras y traspasos recibidos</b><span>${purchases.length}</span><button class="position-delete-link" type="button" data-delete-position="${portfolio.id}" data-position-ticker="${esc(position.ticker)}">${uiIcon("trash", 13, "leading-icon")}Eliminar posición</button></div>
        ${purchases.length ? `<div class="table-scroll"><table><thead><tr><th>FECHA</th><th>ORIGEN</th><th>UNIDADES RECIBIDAS</th><th>UNIDADES ACTUALES</th><th>PRECIO DE ENTRADA</th><th>PRECIO ACTUAL</th><th>VALOR ACTUAL</th><th>REVALORIZACIÓN</th><th>ACCIONES</th></tr></thead><tbody>${purchaseRows}</tbody></table></div>` : `<div class="position-purchases-empty">No hay compras ni traspasos registrados para este activo.</div>`}
      </div>
      <section class="position-dividend-history" aria-label="Dividendos recibidos de ${esc(position.ticker)}">
        <div class="position-purchases-heading"><b>Dividendos recibidos</b><span>${positionDividends.length} ${positionDividends.length === 1 ? "pago" : "pagos"} · ${money(dividendTotal)}</span></div>
        ${positionDividends.length ? `<div class="table-scroll"><table><thead><tr><th>FECHA DE COBRO</th><th>BANCO</th><th>IMPORTE</th><th>NOTAS</th><th>ACCIONES</th></tr></thead><tbody>${positionDividends.map((item) => `<tr><td>${formatDate(item.paid_at)}</td><td>${esc(item.bank || "—")}</td><td>${money(item.amount)}</td><td>${esc(item.notes || "—")}</td><td>${dividendActionsMarkup(item)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="position-purchases-empty">No hay dividendos registrados para este activo.</div>`}
      </section>
    </details>`;
  }).join("");
}

function openPurchaseLots(portfolioId, ticker) {
  const history = transactions
    .filter((item) => item.portfolio_id === portfolioId)
    .flatMap((item) => {
      if (item.side === "MOVE") {
        const events = [];
        if (item.ticker === ticker) events.push({ ...item, side: "SELL" });
        if (item.target_ticker === ticker) {
          events.push({
            ...item,
            ticker: item.target_ticker,
            side: "BUY",
            quantity: item.target_quantity,
            price: item.transfer_value / item.target_quantity,
            isTransfer: true,
            transferSource: item.ticker,
          });
        }
        return events;
      }
      return item.ticker === ticker ? [item] : [];
    })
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
          <span class="history-series-swatch" data-invested="${dataset.borderDash?.length ? "true" : "false"}" style="--series-color:${dataset.borderColor}"></span>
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
        borderColor: item.color || colors[index % colors.length],
        backgroundColor: `${item.color || colors[index % colors.length]}24`,
        borderDash: item.isInvested ? [6, 4] : [],
        fill: !item.isInvested,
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
  if (seriesLegend) renderHistorySeriesLegend(seriesLegend, chart);
  return chart;
}

function historyChartSeries(history, groupBy, totalSeriesName) {
  const sourceSeries = history.series?.length
    ? history.series
    : [{ name: totalSeriesName, points: history.points || [] }];
  return sourceSeries.flatMap((item, index) => {
    const color = palette[index % palette.length];
    return [
      {
        name: groupBy === "total" ? totalSeriesName : item.name,
        points: item.points,
        color,
      },
      ...(item.invested_points?.length
        ? [{
          name: groupBy === "total" ? "Dinero invertido" : `Dinero invertido · ${item.name}`,
          points: item.invested_points,
          color: groupBy === "total" ? "#e7ae6a" : color,
          isInvested: true,
        }]
        : []),
    ];
  });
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
    total: "Valor estimado y dinero invertido de esta cartera a lo largo del tiempo",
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
    const series = historyChartSeries(history, groupBy, "Valor de cartera");
    historyChart = drawHistoryChart(
      $("#portfolio-history-chart"),
      series,
      groupBy !== "total",
      seriesLegend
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
    total: "Valor y dinero invertido en todas tus carteras a lo largo del tiempo",
    asset_type: "Valor y dinero invertido por tipo de activo",
    ticker: "Valor y dinero invertido por ticker",
    portfolio: "Valor y dinero invertido por cartera",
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
      const series = historyChartSeries(history, groupBy, "Patrimonio total");
      globalHistoryChart = drawHistoryChart(
        $("#global-history-chart"),
        series,
        groupBy !== "total",
        seriesLegend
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

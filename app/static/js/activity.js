function getFilteredMovementRows() {
  const ticker = $("#filter-ticker").value.trim().toUpperCase();
  const portfolio = selectedPortfolioId ? String(selectedPortfolioId) : $("#filter-portfolio").value;
  const side = $("#filter-side").value;
  const matchesFilters = (item) =>
    (item.ticker.includes(ticker) || item.target_ticker?.includes(ticker))
    && (!portfolio || String(item.portfolio_id) === portfolio);

  return [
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
}

function movementExportValues(item) {
  return [
    item.traded_at,
    item.side === "MOVE" ? `${item.ticker} → ${item.target_ticker}` : item.ticker,
    item.portfolio,
    item.bank || "",
    item.isDividend ? "Dividendo" : item.side === "BUY" ? "Compra" : item.side === "SELL" ? "Venta" : "Traspaso",
    item.isDividend ? "" : item.side === "MOVE" ? `${item.quantity} → ${item.target_quantity}` : item.quantity,
    item.isDividend ? "" : item.side === "MOVE" ? item.transfer_value : item.price,
    item.total,
    item.isDividend ? item.notes || "" : "",
  ];
}

function movementExportHtml(rows) {
  const headers = ["Fecha", "Activo", "Cartera", "Banco", "Tipo", "Unidades (origen → destino)", "Precio unitario / importe traspaso", "Importe total", "Notas"];
  const tableRows = rows.map((item) => {
    const values = movementExportValues(item);
    values[0] = formatDate(item.traded_at);
    values[5] = item.isDividend
      ? "—"
      : item.side === "MOVE" ? `${number(item.quantity)} → ${number(item.target_quantity)}` : number(item.quantity);
    values[6] = item.isDividend
      ? "—"
      : item.side === "MOVE" ? money(item.transfer_value) : money(item.price);
    values[7] = money(item.total);
    return `<tr>${values.map((value) => `<td>${esc(value ?? "—")}</td>`).join("")}</tr>`;
  }).join("");
  const exportedAt = new Date().toLocaleString("es-ES");

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Historial de movimientos</title>
  <style>
    body{font:14px Arial,sans-serif;color:#26332a;margin:32px}
    h1{font-size:22px;margin:0 0 8px}
    p{color:#66736a;font-size:12px;margin:0 0 20px}
    table{width:100%;border-collapse:collapse;font-size:11px}
    th,td{padding:9px 8px;border:1px solid #dfe5dc;text-align:left}
    th{background:#f1f5ed;color:#49584b}
    tr{break-inside:avoid}
    @media print{body{margin:12mm}thead{display:table-header-group}}
  </style>
</head>
<body>
  <h1>Historial de movimientos</h1>
  <p>${rows.length} ${rows.length === 1 ? "movimiento" : "movimientos"} · Exportado el ${esc(exportedAt)}</p>
  <table><thead><tr>${headers.map((header) => `<th>${header}</th>`).join("")}</tr></thead><tbody>${tableRows}</tbody></table>
</body>
</html>`;
}

function movementExportCsv(rows) {
  const headers = ["Fecha", "Activo", "Cartera", "Banco", "Tipo", "Unidades (origen → destino)", "Precio unitario / importe traspaso (EUR)", "Importe total (EUR)", "Notas"];
  const csvCell = (value) => {
    const text = String(value ?? "");
    const safeText = /^[\s\u0000-\u001f]*[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safeText.replaceAll('"', '""')}"`;
  };
  const csvRows = rows.map(movementExportValues);
  return `\uFEFF${[headers, ...csvRows].map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
}

function downloadMovementFile(content, type, extension) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `movimientos-${new Date().toISOString().slice(0, 10)}.${extension}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportMovementRows(format) {
  const rows = getFilteredMovementRows();
  if (!rows.length) {
    showToast("No hay movimientos que coincidan con los filtros seleccionados.", true);
    return;
  }

  if (format === "csv") {
    downloadMovementFile(
      movementExportCsv(rows),
      "text/csv;charset=utf-8",
      "csv",
    );
    return;
  }

  const html = movementExportHtml(rows);
  if (format === "html") {
    downloadMovementFile(html, "text/html;charset=utf-8", "html");
    return;
  }

  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    showToast("El navegador bloqueó la ventana de impresión. Permite ventanas emergentes para exportar a PDF.", true);
    return;
  }
  printWindow.opener = null;
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  setTimeout(() => {
    if (!printWindow.closed) {
      printWindow.focus();
      printWindow.print();
    }
  }, 250);
}

function renderTransactions() {
  const scopedPortfolio = overviewData.portfolios.find((item) => item.id === selectedPortfolioId);
  $("#transactions-title").innerHTML = scopedPortfolio
    ? `Movimientos <span>de ${esc(scopedPortfolio.name)}.</span>`
    : "Movimientos <span>de inversión.</span>";
  $("#transactions-description").textContent = scopedPortfolio
    ? `Compras, ventas, traspasos y dividendos registrados en ${scopedPortfolio.name}.`
    : "Compras, ventas, traspasos y dividendos, siempre al día.";
  const rows = getFilteredMovementRows();
  const filterKey = JSON.stringify([
    $("#filter-ticker").value.trim().toUpperCase(),
    selectedPortfolioId ? String(selectedPortfolioId) : $("#filter-portfolio").value,
    $("#filter-side").value,
    $("#timeline-range").value,
    $("#timeline-from").value,
    $("#timeline-to").value,
  ]);
  if (filterKey !== transactionTimelineFilterKey) transactionTimelinePage = 0;
  transactionTimelineFilterKey = filterKey;
  $("#transaction-count").textContent = `${rows.length} ${rows.length === 1 ? "movimiento" : "movimientos"}`;
  $("#transactions-empty").classList.toggle("hidden", rows.length > 0);
  $("#transactions-empty").textContent = transactions.length + dividends.length > 0
    ? "No hay movimientos que coincidan con los filtros seleccionados."
    : "Aún no tienes movimientos ni dividendos registrados.";
  $("#transactions-body").innerHTML = rows.map((item) => `
    <tr><td>${item.side === "MOVE" ? `${assetLabelMarkup(item.ticker)}<small class="movement-note">→ ${esc(item.target_ticker)}</small>` : assetLabelMarkup(item.ticker)}${item.isDividend && item.notes ? `<small class="movement-note">${esc(item.notes)}</small>` : ""}</td><td>${esc(item.portfolio)}</td><td>${esc(item.bank || "—")}</td><td><span class="table-tag ${item.side === "SELL" ? "sell" : ""}">${item.isDividend ? "Dividendo" : item.side === "BUY" ? "Compra" : item.side === "SELL" ? "Venta" : "Traspaso"}</span></td><td>${item.isDividend ? "—" : item.side === "MOVE" ? `${number(item.quantity)} → ${number(item.target_quantity)}` : number(item.quantity)}</td><td>${item.isDividend ? "—" : item.side === "MOVE" ? money(item.transfer_value) : money(item.price)}</td><td>${money(item.total)}</td><td>${formatDate(item.traded_at)}</td><td>${item.isDividend ? dividendActionsMarkup(item) : transactionActionsMarkup(item)}</td></tr>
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
  const allDividends = items.every((item) => item.isDividend);
  const countLabel = allDividends
    ? items.length === 1 ? "pago" : "pagos"
    : items.length === 1 ? "movimiento" : "movimientos";
  tooltip.innerHTML = `
    <div class="timeline-tooltip-heading"><b>${date}</b><span>${items.length} ${countLabel}</span></div>
    <div class="timeline-tooltip-operations">${items.map((item) => item.isDividend
      ? `<div class="timeline-tooltip-operation">
          <div class="timeline-tooltip-operation-heading">${assetLabelMarkup(item.ticker)}<span class="table-tag">Dividendo</span></div>
          <div class="timeline-tooltip-grid">
            <div class="timeline-detail-item"><small>CARTERA</small><strong>${esc(item.portfolio)}</strong></div>
            ${item.bank ? `<div class="timeline-detail-item"><small>BANCO</small><strong>${esc(item.bank)}</strong></div>` : ""}
            <div class="timeline-detail-item timeline-tooltip-total"><small>IMPORTE</small><strong>${money(item.total)}</strong></div>
            ${item.notes ? `<div class="timeline-detail-item timeline-tooltip-total"><small>NOTAS</small><strong>${esc(item.notes)}</strong></div>` : ""}
          </div>
        </div>`
      : `<div class="timeline-tooltip-operation">
          <div class="timeline-tooltip-operation-heading">${assetLabelMarkup(item.ticker)}${item.side === "MOVE" ? ` → ${esc(item.target_ticker)}` : ""}<span class="table-tag ${item.side === "SELL" ? "sell" : ""}">${item.side === "BUY" ? "Compra" : item.side === "SELL" ? "Venta" : "Traspaso"}</span></div>
          <div class="timeline-tooltip-grid">
            <div class="timeline-detail-item"><small>CARTERA</small><strong>${esc(item.portfolio)}</strong></div>
            ${item.side !== "MOVE" ? `<div class="timeline-detail-item"><small>BANCO</small><strong>${esc(item.bank || "—")}</strong></div>` : ""}
            <div class="timeline-detail-item"><small>${item.side === "MOVE" ? "PARTICIPACIONES ORIGEN → DESTINO" : "UNIDADES"}</small><strong>${item.side === "MOVE" ? `${number(item.quantity)} → ${number(item.target_quantity)}` : number(item.quantity)}</strong></div>
            <div class="timeline-detail-item"><small>${item.side === "MOVE" ? "IMPORTE TRASPASADO" : "PRECIO"}</small><strong>${money(item.side === "MOVE" ? item.transfer_value : item.price)}</strong></div>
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
        ? `${items[0].ticker}${items[0].side === "MOVE" ? ` → ${items[0].target_ticker}` : ""} · ${items[0].isDividend ? "Dividendo" : items[0].side === "BUY" ? "Compra" : items[0].side === "SELL" ? "Venta" : "Traspaso"}`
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
  hideTimelineTooltip();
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
  panel.innerHTML = `<div class="dividend-day-details-heading"><strong>${esc(formatDate(day))}</strong><b>${items.length} ${items.length === 1 ? "movimiento" : "movimientos"}</b></div><ul>${items.map((item) => `<li><span>${item.side === "MOVE" ? `${assetLabelMarkup(item.ticker)} → ${esc(item.target_ticker)}` : assetLabelMarkup(item.ticker)}<small>${item.isDividend ? `Dividendo · ${esc(item.portfolio)}${item.notes ? ` · ${esc(item.notes)}` : ""}` : `${item.side === "BUY" ? "Compra" : item.side === "SELL" ? "Venta" : "Traspaso"} · ${esc(item.portfolio)} · ${item.side === "MOVE" ? `${number(item.quantity)} → ${number(item.target_quantity)} participaciones · ${money(item.transfer_value)}` : `${esc(item.bank || "—")} · ${number(item.quantity)} ${Number(item.quantity) === 1 ? "unidad" : "unidades"} × ${money(item.price)}`}`}</small></span><strong>${money(item.total)}</strong></li>`).join("")}</ul>`;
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
    <tr><td>${assetLabelMarkup(item.ticker)}</td><td>${esc(item.portfolio)}</td><td>${esc(item.bank || "—")}</td><td>${money(item.amount)}</td><td>${formatDate(item.paid_at)}</td><td>${esc(item.notes || "—")}</td><td>${dividendActionsMarkup(item)}</td></tr>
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
  hideTimelineTooltip();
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

function dividendTickerOptions(portfolioId, selectedTicker = "") {
  const portfolio = overviewData.portfolios.find((item) => item.id === Number(portfolioId));
  const tickers = new Set((portfolio?.positions || []).map((position) => position.ticker));
  if (selectedTicker) tickers.add(selectedTicker);
  return [...tickers].sort().map((ticker) =>
    `<option value="${esc(ticker)}" ${ticker === selectedTicker ? "selected" : ""}>${esc(ticker)}</option>`
  )
    .join("");
}

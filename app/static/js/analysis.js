let analysisRequestId = 0;

function populateAnalysisTickers() {
  const tickers = new Set(
    (overviewData.asset_catalog || [])
      .map((asset) => asset.ticker)
      .filter((ticker) => typeof ticker === "string" && ticker)
  );
  overviewData.portfolios.forEach((portfolio) => {
    portfolio.positions.forEach((position) => tickers.add(position.ticker));
  });
  $("#analysis-ticker-options").innerHTML = [...tickers]
    .sort()
    .map((ticker) => `<option value="${esc(ticker)}"></option>`)
    .join("");
}

function analysisMoney(value, currency, compact = false) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  const code = typeof currency === "string" && /^[A-Z]{3}$/.test(currency) ? currency : null;
  const options = { maximumFractionDigits: 2 };
  if (compact) options.notation = "compact";
  if (code) {
    options.style = "currency";
    options.currency = code;
  }
  const formatted = new Intl.NumberFormat("es-ES", options).format(Number(value));
  return code ? formatted : `${formatted}${currency ? ` ${esc(currency)}` : ""}`;
}

function analysisMultiple(value) {
  return value === null || value === undefined ? "—" : `${number(value, 2)}×`;
}

function analysisPercent(value) {
  return value === null || value === undefined ? "—" : `${number(value * 100, 2)}%`;
}

function analysisRawPercent(value) {
  return value === null || value === undefined ? "—" : `${number(value, 2)}%`;
}

function analysisMetric(label, value, note = "") {
  return `<article class="analysis-detail-card"><small>${esc(label)}</small><strong>${esc(value)}</strong>${note ? `<span>${esc(note)}</span>` : ""}</article>`;
}

function renderAnalysis(data) {
  $("#analysis-company-name").textContent = data.name || data.ticker;
  $("#analysis-company-meta").textContent = [data.ticker, data.sector, data.industry]
    .filter(Boolean)
    .join(" · ");
  const retrievedAt = new Date(data.retrieved_at);
  const retrievedLabel = Number.isNaN(retrievedAt.getTime())
    ? ""
    : retrievedAt.toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" });
  $("#analysis-retrieved").classList.toggle("stale", Boolean(data.stale));
  $("#analysis-retrieved").textContent = data.stale
    ? `Caché temporal · última consulta ${retrievedLabel || "anterior"}`
    : retrievedLabel ? `Actualizado ${retrievedLabel}` : "";

  const keyMetrics = [
    ["Precio de mercado", analysisMoney(data.price, data.currency), data.currency || ""],
    ["PER (últimos 12 meses)", analysisMultiple(data.trailing_pe), "Beneficio por acción histórico"],
    ["Rentabilidad por dividendo", analysisPercent(data.dividend_yield), "Rendimiento anual estimado"],
    ["Capitalización bursátil", analysisMoney(data.market_cap, data.currency, true), "Valor total de mercado"],
  ];
  $("#analysis-key-metrics").innerHTML = keyMetrics.map(([label, value, note], index) => `
    <article class="analysis-key-card${index === 0 ? " primary" : ""}">
      <small>${esc(label)}</small><strong>${esc(value)}</strong><span>${esc(note)}</span>
    </article>
  `).join("");

  const range = data.week_52_low === null && data.week_52_high === null
    ? "—"
    : `${analysisMoney(data.week_52_low, data.currency)} – ${analysisMoney(data.week_52_high, data.currency)}`;
  const metrics = [
    ["PER estimado", analysisMultiple(data.forward_pe)],
    ["Dividendo anual estimado", analysisMoney(data.dividend_rate, data.currency)],
    ["BPA (últimos 12 meses)", analysisMoney(data.trailing_eps, data.currency)],
    ["BPA estimado", analysisMoney(data.forward_eps, data.currency)],
    ["Precio / valor contable", analysisMultiple(data.price_to_book)],
    ["Rentabilidad sobre patrimonio (ROE)", analysisPercent(data.return_on_equity)],
    ["Margen de beneficio", analysisPercent(data.profit_margin)],
    ["Margen operativo", analysisPercent(data.operating_margin)],
    ["Crecimiento de ingresos", analysisPercent(data.revenue_growth)],
    ["Crecimiento de beneficios", analysisPercent(data.earnings_growth)],
    ["Deuda / patrimonio", analysisRawPercent(data.debt_to_equity)],
    ["Beta", data.beta === null ? "—" : number(data.beta, 2)],
    ["Rango de 52 semanas", range],
    ["Valor empresa / EBITDA", analysisMultiple(data.enterprise_to_ebitda)],
  ];
  $("#analysis-detail-metrics").innerHTML = metrics
    .map(([label, value]) => analysisMetric(label, value))
    .join("");
  $("#analysis-results").classList.remove("hidden");
  $("#analysis-status").classList.add("hidden");
}

$("#analysis-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const ticker = $("#analysis-ticker").value.trim().toUpperCase();
  if (!/^[A-Z0-9.^=-]{1,20}$/.test(ticker)) {
    $("#analysis-status").textContent = "Introduce un ticker válido.";
    $("#analysis-status").classList.add("error");
    $("#analysis-status").classList.remove("hidden");
    return;
  }

  const requestId = ++analysisRequestId;
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  $("#analysis-results").classList.add("hidden");
  $("#analysis-status").textContent = `Consultando datos de ${ticker}…`;
  $("#analysis-status").classList.remove("hidden", "error");
  try {
    const data = await api(`/api/analysis/${encodeURIComponent(ticker)}`);
    if (requestId === analysisRequestId) renderAnalysis(data);
  } catch (error) {
    if (requestId === analysisRequestId) {
      $("#analysis-status").textContent = error.message;
      $("#analysis-status").classList.add("error");
    }
  } finally {
    if (requestId === analysisRequestId) button.disabled = false;
  }
});

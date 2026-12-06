from __future__ import annotations

from bisect import bisect_right
from calendar import monthrange
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import Transaction
from app.services.accounting import PositionEvent, expand_position_events
from app.services.market_data import resolve_market_history

def portfolio_history_data(
    transactions: list[Transaction],
    days: int,
    db: Session,
):
    position_events = expand_position_events(transactions)
    tickers = sorted({item.ticker for item in position_events})
    if not tickers:
        return {"points": []}

    end = date.today()
    start = end - timedelta(days=days)
    histories: dict[str, dict[date, float]] = {}
    stale_tickers = []
    unavailable_tickers = []
    for ticker in tickers:
        histories[ticker], stale = resolve_market_history(
            ticker, f"{days + 15}d", start, end, db
        )
        if stale:
            stale_tickers.append(ticker)
        if not histories[ticker]:
            unavailable_tickers.append(ticker)

    db.commit()
    dates = sorted({day for history in histories.values() for day in history if start <= day <= end})
    if not dates:
        return {
            "points": [],
            "stale_tickers": stale_tickers,
            "unavailable_tickers": unavailable_tickers,
        }
    points = []
    for day in dates:
        value = 0.0
        for ticker in tickers:
            quantity = sum(
                float(item.quantity) * (1 if item.side == "BUY" else -1)
                for item in position_events if item.ticker == ticker and item.traded_at <= day
            )
            history = histories[ticker]
            prior_dates = [quote_day for quote_day in history if quote_day <= day]
            if quantity > 0 and prior_dates:
                value += quantity * history[max(prior_dates)]
        points.append({"date": day.isoformat(), "value": value})
    return {
        "points": points,
        "stale_tickers": stale_tickers,
        "unavailable_tickers": unavailable_tickers,
    }


def history_series_data(
    transactions: list[Transaction],
    start: date,
    end: date,
    period: str,
    db: Session,
    group_by: str = "total",
    portfolio_names: dict[int, str] | None = None,
    asset_types: dict[str, str] | None = None,
):
    transactions = expand_position_events(transactions)
    tickers = sorted({item.ticker for item in transactions})
    if not tickers:
        return {
            "points": [],
            "series": [],
            "stale_tickers": [],
            "unavailable_tickers": [],
        }

    histories: dict[str, dict[date, float]] = {}
    stale_tickers = []
    unavailable_tickers = []
    for ticker in tickers:
        histories[ticker], stale = resolve_market_history(
            ticker, period, start, end, db
        )
        if stale:
            stale_tickers.append(ticker)
        if not histories[ticker]:
            unavailable_tickers.append(ticker)

    db.commit()
    dates = sorted({
        day
        for history in histories.values()
        for day in history
        if start <= day <= end
    })
    if not dates:
        return {
            "points": [],
            "series": [],
            "stale_tickers": stale_tickers,
            "unavailable_tickers": unavailable_tickers,
        }

    groups: dict[str, tuple[str, list[PositionEvent]]] = {}
    for transaction in transactions:
        if group_by == "ticker":
            group_key = f"ticker:{transaction.ticker}"
            group_name = transaction.ticker
        elif group_by == "asset_type":
            asset_type = (asset_types or {}).get(transaction.ticker, "alternativo")
            group_key = f"asset_type:{asset_type}"
            group_name = {
                "accion": "Acción",
                "etf": "ETF",
                "fondo": "Fondo",
                "alternativo": "Alternativo",
            }.get(asset_type, "Alternativo")
        elif group_by == "portfolio":
            group_key = f"portfolio:{transaction.portfolio_id}"
            group_name = (portfolio_names or {}).get(
                transaction.portfolio_id, f"Cartera {transaction.portfolio_id}"
            )
        else:
            group_key = "total"
            group_name = "Patrimonio total"
        group_name, group_transactions = groups.setdefault(
            group_key,
            (group_name, []),
        )
        group_transactions.append(transaction)

    series = []
    for group_name, group_transactions in sorted(
        groups.values(),
        key=lambda item: (item[0].casefold(), item[0]),
    ):
        transactions_by_ticker: dict[str, list[PositionEvent]] = defaultdict(list)
        for transaction in group_transactions:
            transactions_by_ticker[transaction.ticker].append(transaction)

        quantity_by_ticker = {ticker: Decimal(0) for ticker in transactions_by_ticker}
        original_cost_by_ticker = {ticker: Decimal(0) for ticker in transactions_by_ticker}
        trade_indexes = {ticker: 0 for ticker in transactions_by_ticker}
        price_dates = {ticker: sorted(histories[ticker]) for ticker in transactions_by_ticker}
        points = []
        invested_points = []
        for day in dates:
            value = 0.0
            invested_value = 0.0
            for ticker, ticker_transactions in transactions_by_ticker.items():
                index = trade_indexes[ticker]
                while index < len(ticker_transactions) and ticker_transactions[index].traded_at <= day:
                    transaction = ticker_transactions[index]
                    quantity = quantity_by_ticker[ticker]
                    if transaction.side == "BUY":
                        new_quantity = quantity + transaction.quantity
                        original_cost_by_ticker[ticker] = (
                            quantity * original_cost_by_ticker[ticker]
                            + transaction.quantity * transaction.original_price
                        ) / new_quantity
                        quantity_by_ticker[ticker] = new_quantity
                    else:
                        quantity -= transaction.quantity
                        quantity_by_ticker[ticker] = quantity
                        if quantity <= 0:
                            quantity_by_ticker[ticker] = Decimal(0)
                            original_cost_by_ticker[ticker] = Decimal(0)
                    index += 1
                trade_indexes[ticker] = index

                available_price_dates = price_dates[ticker]
                price_index = bisect_right(available_price_dates, day) - 1
                quantity = quantity_by_ticker[ticker]
                if quantity > 0:
                    invested_value += float(quantity * original_cost_by_ticker[ticker])
                if quantity > 0 and price_index >= 0:
                    value += float(quantity) * histories[ticker][available_price_dates[price_index]]
            points.append({"date": day.isoformat(), "value": value})
            invested_points.append({"date": day.isoformat(), "value": invested_value})
        series.append({
            "name": group_name,
            "points": points,
            "invested_points": invested_points,
        })

    total_by_date: dict[str, float] = defaultdict(float)
    for item in series:
        for point in item["points"]:
            total_by_date[point["date"]] += point["value"]
    return {
        "points": [
            {"date": day, "value": value}
            for day, value in sorted(total_by_date.items())
        ],
        "series": series,
        "stale_tickers": stale_tickers,
        "unavailable_tickers": unavailable_tickers,
    }


def subtract_one_month(day: date) -> date:
    return subtract_months(day, 1)


def subtract_months(day: date, months: int) -> date:
    month_index = day.month - 1 - months
    year = day.year + month_index // 12
    month = month_index % 12 + 1
    return day.replace(year=year, month=month, day=min(day.day, monthrange(year, month)[1]))


def history_period_for_span(start: date, end: date) -> str:
    span_days = (end - start).days
    if span_days <= 35:
        return "1mo"
    if span_days <= 100:
        return "3mo"
    if span_days <= 190:
        return "6mo"
    if span_days <= 380:
        return "1y"
    if span_days <= 740:
        return "2y"
    if span_days <= 1830:
        return "5y"
    if span_days <= 3655:
        return "10y"
    return "max"


def history_date_range(
    history_range: str,
    transactions: list[Transaction],
    start: date | None,
    end: date | None,
) -> tuple[date, date] | None:
    today = date.today()
    if history_range == "month":
        start = subtract_one_month(today)
        end = today
    elif history_range == "3months":
        start = subtract_months(today, 3)
        end = today
    elif history_range == "6months":
        start = subtract_months(today, 6)
        end = today
    elif history_range == "year":
        start = subtract_months(today, 12)
        end = today
    elif history_range == "ytd":
        start = today.replace(month=1, day=1)
        end = today
    elif history_range == "all":
        if not transactions:
            return None
        start = min(transaction.traded_at for transaction in transactions)
        end = today
    elif history_range == "custom" and (
        start is None or end is None or start > end or end > today
    ):
        raise HTTPException(
            status_code=422,
            detail="Selecciona un intervalo personalizado válido",
        )

    if start is None or end is None:
        raise HTTPException(
            status_code=422,
            detail="Selecciona un intervalo personalizado válido",
        )
    return start, end

from __future__ import annotations

import logging
import math
import threading
import time
from bisect import bisect_right
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import yfinance as yf
from yfinance.exceptions import YFRateLimitError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import MarketAssetName, MarketPriceHistory, MarketQuote

logger = logging.getLogger(__name__)

_quote_cache: dict[str, tuple[float, float | None]] = {}
_quote_lock = threading.Lock()
QUOTE_CACHE_SECONDS = 300
_asset_name_cache: dict[str, tuple[float, str | None]] = {}
_asset_name_lock = threading.Lock()
_asset_name_fetch_lock = threading.Lock()
ASSET_NAME_CACHE_SECONDS = 86400
ASSET_NAME_EMPTY_CACHE_SECONDS = 300
ASSET_NAME_RATE_LIMIT_COOLDOWN_SECONDS = 900
_asset_name_retry_after = 0.0
_history_cache: dict[
    tuple[str, str], tuple[float, dict[date, float], bool]
] = {}
HISTORY_CACHE_SECONDS = 1800
HISTORY_EMPTY_CACHE_SECONDS = 300


def current_asset_name(ticker: str) -> str | None:
    global _asset_name_retry_after
    with _asset_name_fetch_lock:
        now = time.monotonic()
        with _asset_name_lock:
            cached = _asset_name_cache.get(ticker)
            cache_ttl = (
                ASSET_NAME_CACHE_SECONDS if cached and cached[1]
                else ASSET_NAME_EMPTY_CACHE_SECONDS
            )
            if cached and now - cached[0] < cache_ttl:
                return cached[1]
            if now < _asset_name_retry_after:
                return None

        try:
            info = yf.Ticker(ticker).get_info()
            name = None
            if isinstance(info, dict):
                name = info.get("longName") or info.get("shortName")
            name = name.strip() if isinstance(name, str) and name.strip() else None
            if name is None:
                logger.warning("Yahoo Finance no devolvió un nombre para %s", ticker)
        except YFRateLimitError:
            with _asset_name_lock:
                _asset_name_retry_after = max(
                    _asset_name_retry_after,
                    time.monotonic() + ASSET_NAME_RATE_LIMIT_COOLDOWN_SECONDS,
                )
            logger.warning(
                "Yahoo Finance limitó las consultas de nombres; se reintentará más tarde"
            )
            name = None
        except Exception as error:
            logger.warning("No se pudo obtener el nombre de %s: %s", ticker, error)
            name = None

        with _asset_name_lock:
            _asset_name_cache[ticker] = (time.monotonic(), name)
        return name


def resolve_asset_names(tickers: list[str], db: Session) -> dict[str, str]:
    unique_tickers = sorted(set(tickers))
    if not unique_tickers:
        return {}
    saved_names = {
        item.ticker: item
        for item in db.scalars(
            select(MarketAssetName).where(MarketAssetName.ticker.in_(unique_tickers))
        )
    }
    resolved_names = {}
    now = datetime.now(timezone.utc)
    for ticker in unique_tickers:
        saved = saved_names.get(ticker)
        if saved is not None:
            updated_at = saved.updated_at
            if updated_at.tzinfo is None:
                updated_at = updated_at.replace(tzinfo=timezone.utc)
            if now - updated_at < timedelta(seconds=ASSET_NAME_CACHE_SECONDS):
                resolved_names[ticker] = saved.name
                continue

        name = current_asset_name(ticker)
        if name is not None:
            if saved is None:
                saved = MarketAssetName(ticker=ticker, name=name, updated_at=now)
                db.add(saved)
                saved_names[ticker] = saved
            else:
                saved.name = name
                saved.updated_at = now
            resolved_names[ticker] = name
        elif saved is not None:
            resolved_names[ticker] = saved.name

    db.flush()
    return resolved_names


def asset_name_retry_after_seconds() -> int:
    with _asset_name_lock:
        return max(0, int(_asset_name_retry_after - time.monotonic()))


def history_in_euros(ticker: str, period: str) -> dict[date, float]:
    market = yf.Ticker(ticker)
    history = market.history(period=period, interval="1d", auto_adjust=True)
    if history.empty:
        return {}
    prices = {
        stamp.date(): float(row["Close"])
        for stamp, row in history.iterrows()
        if math.isfinite(float(row["Close"]))
    }
    currency = market.fast_info.get("currency")
    if currency == "EUR":
        return prices
    if not currency:
        raise ValueError(f"Yahoo Finance no indicó la divisa de {ticker}")
    fx_history = yf.Ticker(f"EUR{currency}=X").history(
        period=period, interval="1d", auto_adjust=True
    )
    fx_rates = {
        stamp.date(): float(row["Close"])
        for stamp, row in fx_history.iterrows()
        if math.isfinite(float(row["Close"])) and float(row["Close"]) > 0
    }
    if not fx_rates:
        raise ValueError(f"No hay tipo de cambio EUR/{currency} disponible")
    fx_dates = sorted(fx_rates)
    converted = {}
    for day, price in prices.items():
        fx_index = bisect_right(fx_dates, day) - 1
        if fx_index >= 0:
            converted[day] = price / fx_rates[fx_dates[fx_index]]
    return converted


def current_quote(ticker: str) -> float | None:
    now = time.monotonic()
    with _quote_lock:
        cached = _quote_cache.get(ticker)
        if cached and now - cached[0] < QUOTE_CACHE_SECONDS:
            return cached[1]
    try:
        prices = history_in_euros(ticker, "5d")
        price = prices[max(prices)] if prices else None
    except Exception as error:
        logger.warning("No se pudo obtener la cotización de %s: %s", ticker, error)
        price = None
    with _quote_lock:
        _quote_cache[ticker] = (now, price)
    return price


def resolve_market_quotes(
    tickers: list[str], db: Session
) -> tuple[dict[str, float | None], list[str]]:
    stored_quotes = {
        quote.ticker: quote
        for quote in db.scalars(
            select(MarketQuote).where(MarketQuote.ticker.in_(tickers))
        )
    }
    quotes: dict[str, float | None] = {}
    stale_tickers = []
    now = datetime.now(timezone.utc)

    for ticker in tickers:
        price = current_quote(ticker)
        stored_quote = stored_quotes.get(ticker)
        if price is not None:
            quotes[ticker] = price
            if stored_quote is None:
                db.add(MarketQuote(
                    ticker=ticker,
                    price_eur=Decimal(str(price)),
                    updated_at=now,
                ))
            else:
                stored_quote.price_eur = Decimal(str(price))
                stored_quote.updated_at = now
        elif stored_quote is not None:
            quotes[ticker] = float(stored_quote.price_eur)
            stale_tickers.append(ticker)
        else:
            quotes[ticker] = None

    db.flush()
    return quotes, stale_tickers


def resolve_market_history(
    ticker: str,
    period: str,
    start: date,
    end: date,
    db: Session,
) -> tuple[dict[date, float], bool]:
    key = (ticker, period)
    now = time.monotonic()
    with _quote_lock:
        cached = _history_cache.get(key)
        cache_ttl = (
            HISTORY_CACHE_SECONDS if cached and cached[1]
            else HISTORY_EMPTY_CACHE_SECONDS
        )
        if cached and now - cached[0] < cache_ttl:
            return (
                {
                    day: price for day, price in cached[1].items()
                    if start - timedelta(days=15) <= day <= end
                },
                cached[2],
            )

    fetched = {}
    try:
        fetched = history_in_euros(ticker, period)
    except Exception as error:
        logger.warning("No se pudo obtener el histórico de %s: %s", ticker, error)

    if fetched:
        updated_at = datetime.now(timezone.utc)
        saved_history = {
            row.price_date: row
            for row in db.scalars(
                select(MarketPriceHistory).where(
                    MarketPriceHistory.ticker == ticker,
                    MarketPriceHistory.price_date.in_(fetched),
                )
            )
        }
        for day, price in fetched.items():
            saved = saved_history.get(day)
            if saved is None:
                db.add(MarketPriceHistory(
                    ticker=ticker,
                    price_date=day,
                    price_eur=Decimal(str(price)),
                    updated_at=updated_at,
                ))
            else:
                saved.price_eur = Decimal(str(price))
                saved.updated_at = updated_at
        db.flush()

    stored = {
        row.price_date: float(row.price_eur)
        for row in db.scalars(
            select(MarketPriceHistory).where(
                MarketPriceHistory.ticker == ticker,
                MarketPriceHistory.price_date >= start - timedelta(days=15),
                MarketPriceHistory.price_date <= end,
            )
        )
    }
    history = {**stored, **fetched}
    stale = any(day not in fetched for day in stored if start <= day <= end)
    with _quote_lock:
        _history_cache[key] = (now, history, stale)
    return (
        {
            day: price for day, price in history.items()
            if start - timedelta(days=15) <= day <= end
        },
        stale,
    )

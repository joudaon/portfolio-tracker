from __future__ import annotations

import logging
import math
import os
import threading
import time
from bisect import bisect_right
from calendar import monthrange
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Annotated, Literal

import yfinance as yf
from yfinance.exceptions import YFRateLimitError
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import (
    Date,
    DateTime,
    ForeignKey,
    Numeric,
    String,
    UniqueConstraint,
    create_engine,
    delete,
    inspect,
    select,
    text,
)
from sqlalchemy.engine import Connection
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker
from starlette.middleware.sessions import SessionMiddleware

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql+psycopg://portfolio:portfolio_dev@localhost:5432/portfolio",
)
SESSION_SECRET = os.getenv("SESSION_SECRET", "")
if len(SESSION_SECRET) < 32:
    raise RuntimeError("Configura SESSION_SECRET con al menos 32 caracteres aleatorios")
engine = create_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)
password_hasher = PasswordHasher()

app = FastAPI(title="Nummus Portfolio")
app.add_middleware(
    SessionMiddleware,
    secret_key=SESSION_SECRET,
    same_site="lax",
    https_only=os.getenv("COOKIE_SECURE", "false").lower() == "true",
    session_cookie="nummus_session",
    max_age=60 * 60 * 24 * 14,
)
app.mount("/static", StaticFiles(directory="app/static"), name="static")


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    theme_preference: Mapped[str] = mapped_column(
        String(10), default="light", server_default=text("'light'")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class Portfolio(Base):
    __tablename__ = "portfolios"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    strategy: Mapped[str] = mapped_column(String(80), default="Largo plazo")
    currency: Mapped[str] = mapped_column(String(3), default="EUR")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class Asset(Base):
    __tablename__ = "assets"
    __table_args__ = (UniqueConstraint("user_id", "ticker", name="uq_assets_user_ticker"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    ticker: Mapped[str] = mapped_column(String(20))
    asset_type: Mapped[str] = mapped_column(String(20), default="accion")


class MarketQuote(Base):
    __tablename__ = "market_quotes"

    ticker: Mapped[str] = mapped_column(String(20), primary_key=True)
    price_eur: Mapped[Decimal] = mapped_column(Numeric(20, 8))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class MarketAssetName(Base):
    __tablename__ = "market_asset_names"

    ticker: Mapped[str] = mapped_column(String(20), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class MarketPriceHistory(Base):
    __tablename__ = "market_price_history"

    ticker: Mapped[str] = mapped_column(String(20), primary_key=True)
    price_date: Mapped[date] = mapped_column(Date, primary_key=True)
    price_eur: Mapped[Decimal] = mapped_column(Numeric(20, 8))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class Transaction(Base):
    __tablename__ = "transactions"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    portfolio_id: Mapped[int] = mapped_column(ForeignKey("portfolios.id", ondelete="CASCADE"), index=True)
    ticker: Mapped[str] = mapped_column(String(20), index=True)
    side: Mapped[str] = mapped_column(String(4))
    bank: Mapped[str] = mapped_column(String(50), default="", server_default=text("''"))
    quantity: Mapped[Decimal] = mapped_column(Numeric(20, 8))
    price: Mapped[Decimal] = mapped_column(Numeric(20, 8))
    traded_at: Mapped[date] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class Dividend(Base):
    __tablename__ = "dividends"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    portfolio_id: Mapped[int] = mapped_column(ForeignKey("portfolios.id", ondelete="CASCADE"), index=True)
    ticker: Mapped[str] = mapped_column(String(20), index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(20, 8))
    paid_at: Mapped[date] = mapped_column(Date)
    notes: Mapped[str] = mapped_column(String(250), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class SignupInput(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        value = value.strip().lower()
        if "@" not in value or value.startswith("@") or value.endswith("@"):
            raise ValueError("Introduce un email válido")
        return value


class LoginInput(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class ThemePreferenceInput(BaseModel):
    theme_preference: Literal["light", "dark", "system"]


class PortfolioInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    strategy: str = Field(min_length=1, max_length=80)

    @field_validator("name", "strategy")
    @classmethod
    def trim_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Este campo no puede estar vacío")
        return value


class TransactionInput(BaseModel):
    portfolio_id: int
    ticker: str = Field(min_length=1, max_length=20)
    side: Literal["BUY", "SELL"]
    asset_type: Literal["accion", "etf", "fondo", "alternativo"]
    bank: Literal[
        "ING",
        "MyInvestor",
        "DEGIRO",
        "Interactive Brokers",
        "BBVA",
        "Kutxabank",
        "Trade Republic",
        "Cobas",
        "Revolut",
        "Indexa Capital",
    ]
    quantity: Decimal = Field(gt=0, max_digits=20, decimal_places=8)
    price: Decimal = Field(gt=0, max_digits=20, decimal_places=8)
    traded_at: date

    @field_validator("ticker")
    @classmethod
    def normalize_ticker(cls, value: str) -> str:
        value = value.strip().upper()
        if not value:
            raise ValueError("El ticker no puede estar vacío")
        return value


class DividendInput(BaseModel):
    portfolio_id: int
    ticker: str = Field(min_length=1, max_length=20)
    amount: Decimal = Field(gt=0, max_digits=20, decimal_places=8)
    paid_at: date
    notes: str = Field(default="", max_length=250)

    @field_validator("ticker")
    @classmethod
    def normalize_ticker(cls, value: str) -> str:
        value = value.strip().upper()
        if not value:
            raise ValueError("El ticker no puede estar vacío")
        return value


def get_db():
    with SessionLocal() as db:
        yield db


def require_user(request: Request, db: Session = Depends(get_db)) -> User:
    user_id = request.session.get("user_id")
    if not isinstance(user_id, int):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Inicia sesión para continuar")
    user = db.get(User, user_id)
    if user is None:
        request.session.clear()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="La sesión ya no es válida")
    return user


def owned_portfolio(db: Session, user_id: int, portfolio_id: int) -> Portfolio:
    portfolio = db.scalar(
        select(Portfolio).where(Portfolio.id == portfolio_id, Portfolio.user_id == user_id)
    )
    if portfolio is None:
        raise HTTPException(status_code=404, detail="No se encontró esa cartera")
    return portfolio


def user_transactions(db: Session, user_id: int, portfolio_id: int | None = None) -> list[Transaction]:
    query = select(Transaction).where(Transaction.user_id == user_id).order_by(
        Transaction.traded_at, Transaction.id
    )
    if portfolio_id is not None:
        query = query.where(Transaction.portfolio_id == portfolio_id)
    return list(db.scalars(query))


def validate_transaction_sequence(
    transactions: list[Transaction],
    affected_positions: set[tuple[int, str]],
) -> None:
    next_id = max((item.id or 0 for item in transactions), default=0) + 1
    ordered = sorted(
        transactions,
        key=lambda item: (item.traded_at, item.id if item.id is not None else next_id),
    )
    quantities: dict[tuple[int, str], Decimal] = defaultdict(Decimal)
    for item in ordered:
        key = (item.portfolio_id, item.ticker)
        if key not in affected_positions:
            continue
        if item.side == "BUY":
            quantities[key] += item.quantity
        else:
            quantities[key] -= item.quantity
            if quantities[key] < 0:
                raise HTTPException(
                    status_code=422,
                    detail=(
                        f"Este cambio dejaría una venta de {item.ticker} sin unidades "
                        f"suficientes el {item.traded_at.isoformat()}"
                    ),
                )


def save_asset_type(db: Session, user_id: int, ticker: str, asset_type: str) -> None:
    asset = db.scalar(
        select(Asset).where(Asset.user_id == user_id, Asset.ticker == ticker)
    )
    if asset is None:
        db.add(Asset(user_id=user_id, ticker=ticker, asset_type=asset_type))
    else:
        asset.asset_type = asset_type


def calculate_positions(transactions: list[Transaction]) -> dict[tuple[int, str], dict[str, Decimal]]:
    positions: dict[tuple[int, str], dict[str, Decimal]] = {}
    for transaction in transactions:
        key = (transaction.portfolio_id, transaction.ticker)
        position = positions.setdefault(key, {"quantity": Decimal(0), "average_cost": Decimal(0)})
        if transaction.side == "BUY":
            new_quantity = position["quantity"] + transaction.quantity
            position["average_cost"] = (
                position["quantity"] * position["average_cost"]
                + transaction.quantity * transaction.price
            ) / new_quantity
            position["quantity"] = new_quantity
        else:
            position["quantity"] -= transaction.quantity
            if position["quantity"] == 0:
                position["average_cost"] = Decimal(0)
    return {key: value for key, value in positions.items() if value["quantity"] > 0}


def open_tickers_for_portfolio(transactions: list[Transaction], portfolio_id: int) -> set[str]:
    return {
        ticker
        for (position_portfolio_id, ticker) in calculate_positions(transactions)
        if position_portfolio_id == portfolio_id
    }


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


def portfolio_payload(
    portfolio: Portfolio,
    positions: dict,
    quotes: dict[str, float | None],
    asset_types: dict[str, str],
    dividends_received: float = 0.0,
) -> dict:
    items = []
    total = 0.0
    invested = 0.0
    priced_invested = 0.0
    for (portfolio_id, ticker), position in positions.items():
        if portfolio_id != portfolio.id:
            continue
        quote = quotes.get(ticker)
        quantity = float(position["quantity"])
        average_cost = float(position["average_cost"])
        market_value = quantity * quote if quote is not None else None
        invested += quantity * average_cost
        if market_value is not None:
            total += market_value
            priced_invested += quantity * average_cost
        items.append({
            "ticker": ticker,
            "asset_type": asset_types.get(ticker, "accion"),
            "quantity": quantity,
            "average_cost": average_cost,
            "price": quote,
            "market_value": market_value,
            "change_percent": (
                (quote / average_cost - 1) * 100
                if quote is not None and average_cost > 0 else None
            ),
        })
    quotes_complete = all(item["market_value"] is not None for item in items)
    unrealized_gain = (
        total - priced_invested
        if quotes_complete or priced_invested > 0 else None
    )
    unrealized_gain_percent = (
        unrealized_gain / priced_invested * 100
        if unrealized_gain is not None and priced_invested > 0 else None
    )
    total_return = (
        unrealized_gain + dividends_received
        if unrealized_gain is not None else None
    )
    return {
        "id": portfolio.id,
        "name": portfolio.name,
        "strategy": portfolio.strategy,
        "currency": portfolio.currency,
        "value": total,
        "invested_value": invested,
        "unrealized_gain": unrealized_gain,
        "unrealized_gain_percent": unrealized_gain_percent,
        "dividends_received": dividends_received,
        "total_return": total_return,
        "total_return_percent": (
            total_return / invested * 100
            if total_return is not None and invested > 0 else None
        ),
        "profitability_complete": quotes_complete,
        "positions": items,
    }


def ensure_transaction_bank_column(connection: Connection) -> None:
    transaction_columns = {
        column["name"] for column in inspect(connection).get_columns("transactions")
    }
    if "bank" not in transaction_columns:
        connection.execute(
            text("ALTER TABLE transactions ADD COLUMN bank VARCHAR(50) NOT NULL DEFAULT ''")
        )


def ensure_user_theme_column(connection: Connection) -> None:
    user_columns = {
        column["name"] for column in inspect(connection).get_columns("users")
    }
    if "theme_preference" not in user_columns:
        connection.execute(
            text(
                "ALTER TABLE users ADD COLUMN theme_preference "
                "VARCHAR(10) NOT NULL DEFAULT 'light'"
            )
        )


@app.on_event("startup")
def create_tables() -> None:
    Base.metadata.create_all(bind=engine)
    with engine.begin() as connection:
        ensure_transaction_bank_column(connection)
        ensure_user_theme_column(connection)
    with SessionLocal() as db:
        known_assets = set(db.execute(select(Asset.user_id, Asset.ticker)).all())
        old_tickers = db.execute(
            select(Transaction.user_id, Transaction.ticker).distinct()
        ).all()
        for user_id, ticker in old_tickers:
            if (user_id, ticker) not in known_assets:
                db.add(Asset(user_id=user_id, ticker=ticker, asset_type="accion"))
        db.commit()


@app.get("/")
def home():
    return FileResponse("app/templates/index.html")


@app.post("/api/auth/signup", status_code=201)
def signup(data: SignupInput, request: Request, db: Session = Depends(get_db)):
    if db.scalar(select(User.id).where(User.email == data.email)) is not None:
        raise HTTPException(status_code=409, detail="Ya existe una cuenta con ese email")
    user = User(email=data.email, password_hash=password_hasher.hash(data.password))
    db.add(user)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Ya existe una cuenta con ese email") from error
    db.refresh(user)
    request.session["user_id"] = user.id
    return {"email": user.email, "theme_preference": user.theme_preference}


@app.post("/api/auth/login")
def login(data: LoginInput, request: Request, db: Session = Depends(get_db)):
    email = data.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    try:
        valid = user is not None and password_hasher.verify(user.password_hash, data.password)
    except (VerifyMismatchError, InvalidHashError):
        valid = False
    if not valid:
        raise HTTPException(status_code=401, detail="Email o contraseña incorrectos")
    request.session.clear()
    request.session["user_id"] = user.id
    return {"email": user.email, "theme_preference": user.theme_preference}


@app.post("/api/auth/logout")
def logout(request: Request):
    request.session.clear()
    return {"ok": True}


@app.get("/api/auth/me")
def me(user: User = Depends(require_user)):
    return {"email": user.email, "theme_preference": user.theme_preference}


@app.patch("/api/auth/preferences")
def update_auth_preferences(
    data: ThemePreferenceInput,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    user.theme_preference = data.theme_preference
    db.commit()
    return {"theme_preference": user.theme_preference}


@app.get("/api/overview")
def overview(user: User = Depends(require_user), db: Session = Depends(get_db)):
    portfolios = list(db.scalars(select(Portfolio).where(Portfolio.user_id == user.id).order_by(Portfolio.id)))
    positions = calculate_positions(user_transactions(db, user.id))
    asset_types = {
        asset.ticker: asset.asset_type
        for asset in db.scalars(select(Asset).where(Asset.user_id == user.id))
    }
    tickers = sorted({ticker for _, ticker in positions})
    quotes, stale_tickers = resolve_market_quotes(tickers, db)
    db.commit()
    dividends_received_by_portfolio: dict[int, float] = defaultdict(float)
    for portfolio_id, amount in db.execute(
        select(Dividend.portfolio_id, Dividend.amount).where(Dividend.user_id == user.id)
    ):
        dividends_received_by_portfolio[portfolio_id] += float(amount)
    payloads = [
        portfolio_payload(
            portfolio,
            positions,
            quotes,
            asset_types,
            dividends_received_by_portfolio[portfolio.id],
        )
        for portfolio in portfolios
    ]
    total = sum(portfolio["value"] for portfolio in payloads)
    asset_values: dict[str, float] = defaultdict(float)
    type_values: dict[str, float] = defaultdict(float)
    for portfolio in payloads:
        for item in portfolio["positions"]:
            if item["market_value"] is not None:
                asset_values[item["ticker"]] += item["market_value"]
                type_values[item["asset_type"]] += item["market_value"]
    strategy_values: dict[str, float] = defaultdict(float)
    for portfolio in payloads:
        strategy_values[portfolio["strategy"]] += portfolio["value"]
    return {
        "total_value": total,
        "portfolios": payloads,
        "assets": [{"name": key, "value": value} for key, value in sorted(asset_values.items())],
        "asset_types": [{"name": key, "value": value} for key, value in sorted(type_values.items())],
        "strategies": [{"name": key, "value": value} for key, value in sorted(strategy_values.items())],
        "asset_catalog": [{"ticker": ticker, "asset_type": asset_type} for ticker, asset_type in sorted(asset_types.items())],
        "quotes_unavailable": [ticker for ticker, quote in quotes.items() if quote is None],
        "quotes_stale": stale_tickers,
    }


@app.get("/api/asset-names")
def market_asset_names(
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    tickers = set(db.scalars(
        select(Transaction.ticker).where(Transaction.user_id == user.id)
    ))
    tickers.update(db.scalars(
        select(Dividend.ticker).where(Dividend.user_id == user.id)
    ))
    names = resolve_asset_names(sorted(tickers), db)
    db.commit()
    with _asset_name_lock:
        retry_after_seconds = max(
            0,
            int(_asset_name_retry_after - time.monotonic()),
        )
    return {
        "names": names,
        "unavailable_tickers": sorted(tickers - names.keys()),
        "retry_after_seconds": retry_after_seconds,
    }


@app.post("/api/portfolios", status_code=201)
def create_portfolio(
    data: PortfolioInput,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    portfolio = Portfolio(user_id=user.id, name=data.name, strategy=data.strategy)
    db.add(portfolio)
    db.commit()
    db.refresh(portfolio)
    return {"id": portfolio.id, "name": portfolio.name, "strategy": portfolio.strategy}


@app.delete("/api/portfolios/{portfolio_id}")
def delete_portfolio(
    portfolio_id: int,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    portfolio = owned_portfolio(db, user.id, portfolio_id)
    db.execute(
        delete(Transaction).where(
            Transaction.user_id == user.id,
            Transaction.portfolio_id == portfolio.id,
        )
    )
    db.execute(
        delete(Dividend).where(
            Dividend.user_id == user.id,
            Dividend.portfolio_id == portfolio.id,
        )
    )
    db.delete(portfolio)
    db.commit()
    return {"ok": True}


@app.delete("/api/portfolios/{portfolio_id}/positions/{ticker}")
def delete_position(
    portfolio_id: int,
    ticker: str,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    portfolio = owned_portfolio(db, user.id, portfolio_id)
    ticker = ticker.strip().upper()
    if not ticker or len(ticker) > 20:
        raise HTTPException(status_code=422, detail="El ticker no es válido")

    transaction_exists = db.scalar(
        select(Transaction.id)
        .where(
            Transaction.user_id == user.id,
            Transaction.portfolio_id == portfolio.id,
            Transaction.ticker == ticker,
        )
        .limit(1)
    )
    if transaction_exists is None:
        raise HTTPException(status_code=404, detail="No se encontró esa posición")

    db.execute(
        delete(Transaction).where(
            Transaction.user_id == user.id,
            Transaction.portfolio_id == portfolio.id,
            Transaction.ticker == ticker,
        )
    )
    db.execute(
        delete(Dividend).where(
            Dividend.user_id == user.id,
            Dividend.portfolio_id == portfolio.id,
            Dividend.ticker == ticker,
        )
    )

    remaining_history = db.scalar(
        select(Transaction.id)
        .where(Transaction.user_id == user.id, Transaction.ticker == ticker)
        .limit(1)
    ) or db.scalar(
        select(Dividend.id)
        .where(Dividend.user_id == user.id, Dividend.ticker == ticker)
        .limit(1)
    )
    if remaining_history is None:
        db.execute(
            delete(Asset).where(Asset.user_id == user.id, Asset.ticker == ticker)
        )

    db.commit()
    return {"ok": True}


@app.get("/api/transactions")
def list_transactions(user: User = Depends(require_user), db: Session = Depends(get_db)):
    portfolios = {
        portfolio.id: portfolio.name
        for portfolio in db.scalars(select(Portfolio).where(Portfolio.user_id == user.id))
    }
    return [
        {
            "id": item.id,
            "portfolio_id": item.portfolio_id,
            "portfolio": portfolios[item.portfolio_id],
            "ticker": item.ticker,
            "side": item.side,
            "bank": item.bank,
            "quantity": float(item.quantity),
            "price": float(item.price),
            "total": float(item.quantity * item.price),
            "traded_at": item.traded_at.isoformat(),
        }
        for item in db.scalars(
            select(Transaction).where(Transaction.user_id == user.id).order_by(Transaction.traded_at.desc(), Transaction.id.desc())
        )
    ]


@app.post("/api/transactions", status_code=201)
def create_transaction(
    data: TransactionInput,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    owned_portfolio(db, user.id, data.portfolio_id)
    existing = user_transactions(db, user.id, data.portfolio_id)
    transaction = Transaction(
        user_id=user.id,
        portfolio_id=data.portfolio_id,
        ticker=data.ticker,
        side=data.side,
        bank=data.bank,
        quantity=data.quantity,
        price=data.price,
        traded_at=data.traded_at,
    )
    validate_transaction_sequence(
        [*existing, transaction],
        {(data.portfolio_id, data.ticker)},
    )
    save_asset_type(db, user.id, data.ticker, data.asset_type)
    db.add(transaction)
    db.commit()
    db.refresh(transaction)
    return {"id": transaction.id}


@app.patch("/api/transactions/{transaction_id}")
def update_transaction(
    transaction_id: int,
    data: TransactionInput,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    transaction = db.scalar(
        select(Transaction).where(
            Transaction.id == transaction_id,
            Transaction.user_id == user.id,
        )
    )
    if transaction is None:
        raise HTTPException(status_code=404, detail="No se encontró ese movimiento")
    owned_portfolio(db, user.id, data.portfolio_id)
    old_position = (transaction.portfolio_id, transaction.ticker)
    new_position = (data.portfolio_id, data.ticker)
    candidate = user_transactions(db, user.id)
    replacement = Transaction(
        id=transaction.id,
        user_id=user.id,
        portfolio_id=data.portfolio_id,
        ticker=data.ticker,
        side=data.side,
        bank=data.bank,
        quantity=data.quantity,
        price=data.price,
        traded_at=data.traded_at,
    )
    candidate = [
        replacement if item.id == transaction_id else item
        for item in candidate
    ]
    validate_transaction_sequence(candidate, {old_position, new_position})

    transaction.portfolio_id = data.portfolio_id
    transaction.ticker = data.ticker
    transaction.side = data.side
    transaction.bank = data.bank
    transaction.quantity = data.quantity
    transaction.price = data.price
    transaction.traded_at = data.traded_at
    save_asset_type(db, user.id, data.ticker, data.asset_type)
    db.commit()
    return {"id": transaction.id}


@app.delete("/api/transactions/{transaction_id}")
def remove_transaction(
    transaction_id: int,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    transaction = db.scalar(
        select(Transaction).where(
            Transaction.id == transaction_id,
            Transaction.user_id == user.id,
        )
    )
    if transaction is None:
        raise HTTPException(status_code=404, detail="No se encontró ese movimiento")
    affected_position = (transaction.portfolio_id, transaction.ticker)
    candidate = [
        item for item in user_transactions(db, user.id)
        if item.id != transaction_id
    ]
    validate_transaction_sequence(candidate, {affected_position})
    db.delete(transaction)
    db.commit()
    return {"ok": True}


@app.get("/api/dividends")
def list_dividends(user: User = Depends(require_user), db: Session = Depends(get_db)):
    portfolios = {
        portfolio.id: portfolio.name
        for portfolio in db.scalars(select(Portfolio).where(Portfolio.user_id == user.id))
    }
    return [
        {
            "id": item.id,
            "portfolio_id": item.portfolio_id,
            "portfolio": portfolios[item.portfolio_id],
            "ticker": item.ticker,
            "amount": float(item.amount),
            "paid_at": item.paid_at.isoformat(),
            "notes": item.notes,
        }
        for item in db.scalars(
            select(Dividend).where(Dividend.user_id == user.id).order_by(Dividend.paid_at.desc(), Dividend.id.desc())
        )
    ]


@app.post("/api/dividends", status_code=201)
def create_dividend(
    data: DividendInput,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    owned_portfolio(db, user.id, data.portfolio_id)
    if data.ticker not in open_tickers_for_portfolio(
        user_transactions(db, user.id, data.portfolio_id), data.portfolio_id
    ):
        raise HTTPException(
            status_code=422,
            detail="El ticker debe tener una posición abierta en la cartera seleccionada",
        )
    dividend = Dividend(
        user_id=user.id,
        portfolio_id=data.portfolio_id,
        ticker=data.ticker,
        amount=data.amount,
        paid_at=data.paid_at,
        notes=data.notes.strip(),
    )
    db.add(dividend)
    db.commit()
    db.refresh(dividend)
    return {"id": dividend.id}


def portfolio_history_data(
    transactions: list[Transaction],
    days: int,
    db: Session,
):
    tickers = sorted({item.ticker for item in transactions})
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
                for item in transactions if item.ticker == ticker and item.traded_at <= day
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

    groups: dict[str, tuple[str, list[Transaction]]] = {}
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
        transactions_by_ticker: dict[str, list[Transaction]] = defaultdict(list)
        for transaction in group_transactions:
            transactions_by_ticker[transaction.ticker].append(transaction)

        quantity_by_ticker = {ticker: Decimal(0) for ticker in transactions_by_ticker}
        trade_indexes = {ticker: 0 for ticker in transactions_by_ticker}
        price_dates = {ticker: sorted(histories[ticker]) for ticker in transactions_by_ticker}
        points = []
        for day in dates:
            value = 0.0
            for ticker, ticker_transactions in transactions_by_ticker.items():
                index = trade_indexes[ticker]
                while (
                    index < len(ticker_transactions)
                    and ticker_transactions[index].traded_at <= day
                ):
                    transaction = ticker_transactions[index]
                    quantity_by_ticker[ticker] += transaction.quantity * (
                        1 if transaction.side == "BUY" else -1
                    )
                    index += 1
                trade_indexes[ticker] = index

                available_price_dates = price_dates[ticker]
                price_index = bisect_right(available_price_dates, day) - 1
                quantity = quantity_by_ticker[ticker]
                if quantity > 0 and price_index >= 0:
                    value += float(quantity) * histories[ticker][available_price_dates[price_index]]
            points.append({"date": day.isoformat(), "value": value})
        series.append({"name": group_name, "points": points})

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


@app.get("/api/history")
def total_portfolio_history(
    history_range: Annotated[
        Literal["month", "3months", "6months", "year", "ytd", "all", "custom"],
        Query(alias="range"),
    ] = "month",
    group_by: Literal["total", "asset_type", "ticker", "portfolio"] = "total",
    start: date | None = None,
    end: date | None = None,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    transactions = user_transactions(db, user.id)
    date_range = history_date_range(history_range, transactions, start, end)
    if date_range is None:
        return {
            "points": [],
            "series": [],
            "stale_tickers": [],
            "unavailable_tickers": [],
        }
    start, end = date_range

    assets = {
        asset.ticker: asset.asset_type
        for asset in db.scalars(select(Asset).where(Asset.user_id == user.id))
    }
    portfolios = {
        portfolio.id: portfolio.name
        for portfolio in db.scalars(select(Portfolio).where(Portfolio.user_id == user.id))
    }
    return history_series_data(
        transactions,
        start,
        end,
        history_period_for_span(start, end),
        db,
        group_by,
        portfolios,
        assets,
    )


@app.get("/api/portfolios/{portfolio_id}/history")
def portfolio_history(
    portfolio_id: int,
    history_range: Annotated[
        Literal["month", "3months", "6months", "year", "ytd", "all", "custom"] | None,
        Query(alias="range"),
    ] = None,
    group_by: Literal["total", "asset_type", "ticker"] = "total",
    start: date | None = None,
    end: date | None = None,
    days: Annotated[int | None, Query(ge=30, le=365)] = None,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    owned_portfolio(db, user.id, portfolio_id)
    transactions = user_transactions(db, user.id, portfolio_id)
    if history_range is None:
        end = date.today()
        start = end - timedelta(days=days or 90)
    else:
        date_range = history_date_range(history_range, transactions, start, end)
        if date_range is None:
            return {
                "points": [],
                "series": [],
                "stale_tickers": [],
                "unavailable_tickers": [],
            }
        start, end = date_range

    assets = {
        asset.ticker: asset.asset_type
        for asset in db.scalars(select(Asset).where(Asset.user_id == user.id))
    }
    return history_series_data(
        transactions,
        start,
        end,
        history_period_for_span(start, end),
        db,
        group_by,
        asset_types=assets,
    )

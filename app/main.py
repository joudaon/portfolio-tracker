from __future__ import annotations

import logging
import os
import re
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Annotated, Literal

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import delete, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.middleware.sessions import SessionMiddleware
from yfinance.exceptions import YFException, YFRateLimitError, YFTickerMissingError

from app.database import (
    SessionLocal,
    create_tables,
    engine,
    ensure_dividend_bank_column,
    ensure_fund_transfer_columns,
    ensure_transaction_bank_column,
    ensure_user_theme_column,
    get_db,
)
from app.models import (
    Asset,
    Base,
    Dividend,
    DividendInput,
    FundTransferInput,
    LoginInput,
    MarketAssetName,
    MarketPriceHistory,
    MarketQuote,
    PasswordChangeInput,
    Portfolio,
    PortfolioInput,
    SignupInput,
    ThemePreferenceInput,
    Transaction,
    TransactionInput,
    User,
)
from app.services.accounting import (
    calculate_positions,
    open_tickers_for_portfolio,
    save_asset_type,
    validate_transaction_sequence,
)
from app.services.history import (
    history_date_range,
    history_period_for_span,
    history_series_data,
    portfolio_history_data,
    subtract_months,
)
from app.services.market_data import (
    asset_name_retry_after_seconds,
    current_asset_name,
    current_quote,
    fundamental_analysis,
    history_in_euros,
    resolve_asset_names,
    resolve_market_history,
    resolve_market_quotes,
)
from app.services.portfolio import portfolio_payload

logger = logging.getLogger(__name__)
SESSION_SECRET = os.getenv("SESSION_SECRET", "")
if len(SESSION_SECRET) < 32:
    raise RuntimeError("Configura SESSION_SECRET con al menos 32 caracteres aleatorios")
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
app.add_event_handler("startup", create_tables)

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


def validate_dividend_position(
    db: Session,
    user_id: int,
    portfolio_id: int,
    ticker: str,
) -> None:
    if ticker not in open_tickers_for_portfolio(
        user_transactions(db, user_id, portfolio_id), portfolio_id
    ):
        raise HTTPException(
            status_code=422,
            detail="El ticker debe tener una posición abierta en la cartera seleccionada",
        )


def has_fund_transfer(db: Session, user_id: int, ticker: str) -> bool:
    return db.scalar(
        select(Transaction.id)
        .where(
            Transaction.user_id == user_id,
            Transaction.side == "MOVE",
            or_(
                Transaction.ticker == ticker,
                Transaction.target_ticker == ticker,
            ),
        )
        .limit(1)
    ) is not None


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


@app.patch("/api/auth/password")
def change_password(
    data: PasswordChangeInput,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    try:
        password_hasher.verify(user.password_hash, data.current_password)
    except (InvalidHashError, VerifyMismatchError):
        raise HTTPException(status_code=400, detail="La contraseña actual no es correcta")
    user.password_hash = password_hasher.hash(data.new_password)
    db.commit()
    return {"ok": True}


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
        select(Transaction.target_ticker).where(
            Transaction.user_id == user.id,
            Transaction.side == "MOVE",
            Transaction.target_ticker.is_not(None),
        )
    ))
    tickers.update(db.scalars(
        select(Dividend.ticker).where(Dividend.user_id == user.id)
    ))
    names = resolve_asset_names(sorted(tickers), db)
    db.commit()
    return {
        "names": names,
        "unavailable_tickers": sorted(tickers - names.keys()),
        "retry_after_seconds": asset_name_retry_after_seconds(),
    }


@app.get("/api/analysis/{ticker}")
def analyze_ticker(
    ticker: str,
    user: User = Depends(require_user),
):
    ticker = ticker.strip().upper()
    if not re.fullmatch(r"[A-Z0-9.^=-]{1,20}", ticker):
        raise HTTPException(status_code=422, detail="Introduce un ticker válido")
    try:
        analysis = fundamental_analysis(ticker)
    except YFTickerMissingError as error:
        raise HTTPException(status_code=404, detail=f"No se encontraron datos para {ticker}") from error
    except YFRateLimitError as error:
        logger.warning("Yahoo Finance limitó el análisis de %s", ticker)
        raise HTTPException(
            status_code=503,
            detail="Yahoo Finance limitó las consultas. Inténtalo de nuevo más tarde.",
        ) from error
    except YFException as error:
        logger.warning("No se pudo obtener el análisis de %s: %s", ticker, error)
        raise HTTPException(
            status_code=502,
            detail="No se pudieron obtener los datos fundamentales del proveedor.",
        ) from error
    if analysis is None:
        raise HTTPException(status_code=404, detail=f"No se encontraron datos para {ticker}")
    return analysis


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
            or_(
                Transaction.ticker == ticker,
                (Transaction.side == "MOVE") & (Transaction.target_ticker == ticker),
            ),
        )
        .limit(1)
    )
    if transaction_exists is None:
        raise HTTPException(status_code=404, detail="No se encontró esa posición")

    linked_transfer = db.scalar(
        select(Transaction.id)
        .where(
            Transaction.user_id == user.id,
            Transaction.portfolio_id == portfolio.id,
            Transaction.side == "MOVE",
            or_(
                Transaction.ticker == ticker,
                Transaction.target_ticker == ticker,
            ),
        )
        .limit(1)
    )
    if linked_transfer is not None:
        raise HTTPException(
            status_code=409,
            detail="Elimina primero los traspasos vinculados a esta posición",
        )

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
            "target_ticker": item.target_ticker,
            "target_quantity": (
                float(item.target_quantity) if item.target_quantity is not None else None
            ),
            "transfer_value": (
                float(item.transfer_value) if item.transfer_value is not None else None
            ),
            "total": float(
                item.transfer_value
                if item.side == "MOVE" and item.transfer_value is not None
                else item.quantity * item.price
            ),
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
    if data.asset_type != "fondo" and has_fund_transfer(db, user.id, data.ticker):
        raise HTTPException(
            status_code=422,
            detail="Los activos vinculados a un traspaso deben mantenerse clasificados como fondos",
        )
    save_asset_type(db, user.id, data.ticker, data.asset_type)
    db.add(transaction)
    db.commit()
    db.refresh(transaction)
    return {"id": transaction.id}


@app.post("/api/fund-transfers", status_code=201)
def create_fund_transfer(
    data: FundTransferInput,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    owned_portfolio(db, user.id, data.portfolio_id)
    if data.source_ticker == data.target_ticker:
        raise HTTPException(status_code=422, detail="El fondo de origen y destino deben ser distintos")
    if not re.fullmatch(r"[A-Z0-9.^=-]{1,20}", data.source_ticker) or not re.fullmatch(
        r"[A-Z0-9.^=-]{1,20}", data.target_ticker
    ):
        raise HTTPException(status_code=422, detail="Introduce tickers de fondo válidos")

    source_asset = db.scalar(
        select(Asset).where(
            Asset.user_id == user.id,
            Asset.ticker == data.source_ticker,
        )
    )
    if source_asset is None or source_asset.asset_type != "fondo":
        raise HTTPException(status_code=422, detail="El activo de origen debe estar clasificado como fondo")
    target_asset = db.scalar(
        select(Asset).where(
            Asset.user_id == user.id,
            Asset.ticker == data.target_ticker,
        )
    )
    if target_asset is not None and target_asset.asset_type != "fondo":
        raise HTTPException(status_code=422, detail="El activo de destino debe estar clasificado como fondo")
    if target_asset is None and has_fund_transfer(db, user.id, data.target_ticker):
        raise HTTPException(status_code=422, detail="El activo de destino debe estar clasificado como fondo")

    existing = user_transactions(db, user.id, data.portfolio_id)
    transfer = Transaction(
        user_id=user.id,
        portfolio_id=data.portfolio_id,
        ticker=data.source_ticker,
        side="MOVE",
        bank="",
        quantity=data.source_quantity,
        price=data.transfer_value / data.source_quantity,
        target_ticker=data.target_ticker,
        target_quantity=data.target_quantity,
        transfer_value=data.transfer_value,
        traded_at=data.traded_at,
    )
    validate_transaction_sequence(
        [*existing, transfer],
        {
            (data.portfolio_id, data.source_ticker),
            (data.portfolio_id, data.target_ticker),
        },
    )
    save_asset_type(db, user.id, data.target_ticker, "fondo")
    db.add(transfer)
    db.commit()
    db.refresh(transfer)
    return {"id": transfer.id}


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
    if transaction.side == "MOVE":
        raise HTTPException(
            status_code=422,
            detail="Los traspasos no se pueden editar; bórralo y regístralo de nuevo",
        )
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

    if data.asset_type != "fondo" and has_fund_transfer(db, user.id, data.ticker):
        raise HTTPException(
            status_code=422,
            detail="Los activos vinculados a un traspaso deben mantenerse clasificados como fondos",
        )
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
    affected_positions = {(transaction.portfolio_id, transaction.ticker)}
    if transaction.side == "MOVE" and transaction.target_ticker:
        affected_positions.add((transaction.portfolio_id, transaction.target_ticker))
    candidate = [
        item for item in user_transactions(db, user.id)
        if item.id != transaction_id
    ]
    validate_transaction_sequence(candidate, affected_positions)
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
            "bank": item.bank,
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
    validate_dividend_position(db, user.id, data.portfolio_id, data.ticker)
    dividend = Dividend(
        user_id=user.id,
        portfolio_id=data.portfolio_id,
        ticker=data.ticker,
        bank=data.bank,
        amount=data.amount,
        paid_at=data.paid_at,
        notes=data.notes.strip(),
    )
    db.add(dividend)
    db.commit()
    db.refresh(dividend)
    return {"id": dividend.id}


@app.patch("/api/dividends/{dividend_id}")
def update_dividend(
    dividend_id: int,
    data: DividendInput,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    dividend = db.scalar(
        select(Dividend).where(
            Dividend.id == dividend_id,
            Dividend.user_id == user.id,
        )
    )
    if dividend is None:
        raise HTTPException(status_code=404, detail="No se encontró ese dividendo")
    owned_portfolio(db, user.id, data.portfolio_id)
    if (dividend.portfolio_id, dividend.ticker) != (data.portfolio_id, data.ticker):
        validate_dividend_position(db, user.id, data.portfolio_id, data.ticker)
    dividend.portfolio_id = data.portfolio_id
    dividend.ticker = data.ticker
    dividend.bank = data.bank
    dividend.amount = data.amount
    dividend.paid_at = data.paid_at
    dividend.notes = data.notes.strip()
    db.commit()
    return {"id": dividend.id}


@app.delete("/api/dividends/{dividend_id}")
def remove_dividend(
    dividend_id: int,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    dividend = db.scalar(
        select(Dividend).where(
            Dividend.id == dividend_id,
            Dividend.user_id == user.id,
        )
    )
    if dividend is None:
        raise HTTPException(status_code=404, detail="No se encontró ese dividendo")
    db.delete(dividend)
    db.commit()
    return {"ok": True}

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

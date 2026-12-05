from __future__ import annotations

from collections import defaultdict
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Asset, Transaction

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

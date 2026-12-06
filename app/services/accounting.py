from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Asset, Transaction


@dataclass(frozen=True)
class PositionEvent:
    id: int | None
    portfolio_id: int
    ticker: str
    side: str
    quantity: Decimal
    price: Decimal
    original_price: Decimal
    traded_at: date
    is_transfer: bool = False


def expand_position_events(transactions: list[Transaction]) -> list[PositionEvent]:
    origin_positions: dict[tuple[int, str], dict[str, Decimal]] = {}
    events = []
    next_id = max((item.id or 0 for item in transactions), default=0) + 1
    ordered = sorted(
        transactions,
        key=lambda item: (
            item.traded_at,
            item.id if item.id is not None else next_id,
        ),
    )
    for transaction in ordered:
        source_key = (transaction.portfolio_id, transaction.ticker)
        source = origin_positions.setdefault(
            source_key,
            {"quantity": Decimal(0), "average_cost": Decimal(0)},
        )
        if transaction.side == "BUY":
            events.append(PositionEvent(
                id=transaction.id,
                portfolio_id=transaction.portfolio_id,
                ticker=transaction.ticker,
                side="BUY",
                quantity=transaction.quantity,
                price=transaction.price,
                original_price=transaction.price,
                traded_at=transaction.traded_at,
            ))
            new_quantity = source["quantity"] + transaction.quantity
            source["average_cost"] = (
                source["quantity"] * source["average_cost"]
                + transaction.quantity * transaction.price
            ) / new_quantity
            source["quantity"] = new_quantity
            continue

        if transaction.side == "MOVE":
            if (
                transaction.target_ticker is None
                or transaction.target_quantity is None
                or transaction.transfer_value is None
            ):
                raise ValueError(f"El traspaso {transaction.id} está incompleto")
            source_origin_cost = source["average_cost"]
            target_price = transaction.transfer_value / transaction.target_quantity
            target_origin_price = (
                transaction.quantity * source_origin_cost / transaction.target_quantity
            )
            events.extend([
                PositionEvent(
                    id=transaction.id,
                    portfolio_id=transaction.portfolio_id,
                    ticker=transaction.ticker,
                    side="SELL",
                    quantity=transaction.quantity,
                    price=transaction.price,
                    original_price=source_origin_cost,
                    traded_at=transaction.traded_at,
                    is_transfer=True,
                ),
                PositionEvent(
                    id=transaction.id,
                    portfolio_id=transaction.portfolio_id,
                    ticker=transaction.target_ticker,
                    side="BUY",
                    quantity=transaction.target_quantity,
                    price=target_price,
                    original_price=target_origin_price,
                    traded_at=transaction.traded_at,
                    is_transfer=True,
                ),
            ])
            source["quantity"] -= transaction.quantity
            if source["quantity"] <= 0:
                source["quantity"] = Decimal(0)
                source["average_cost"] = Decimal(0)

            target_key = (transaction.portfolio_id, transaction.target_ticker)
            target = origin_positions.setdefault(
                target_key,
                {"quantity": Decimal(0), "average_cost": Decimal(0)},
            )
            target_quantity = target["quantity"] + transaction.target_quantity
            target["average_cost"] = (
                target["quantity"] * target["average_cost"]
                + transaction.target_quantity * target_origin_price
            ) / target_quantity
            target["quantity"] = target_quantity
            continue

        events.append(PositionEvent(
            id=transaction.id,
            portfolio_id=transaction.portfolio_id,
            ticker=transaction.ticker,
            side="SELL",
            quantity=transaction.quantity,
            price=transaction.price,
            original_price=source["average_cost"],
            traded_at=transaction.traded_at,
        ))
        source["quantity"] -= transaction.quantity
        if source["quantity"] <= 0:
            source["quantity"] = Decimal(0)
            source["average_cost"] = Decimal(0)
    return events


def validate_transaction_sequence(
    transactions: list[Transaction],
    affected_positions: set[tuple[int, str]],
) -> None:
    affected_portfolios = {portfolio_id for portfolio_id, _ in affected_positions}
    quantities: dict[tuple[int, str], Decimal] = defaultdict(Decimal)
    for item in expand_position_events(transactions):
        if item.portfolio_id not in affected_portfolios:
            continue
        if item.side == "BUY":
            quantities[(item.portfolio_id, item.ticker)] += item.quantity
        else:
            key = (item.portfolio_id, item.ticker)
            quantities[key] -= item.quantity
            if quantities[key] < 0:
                operation = "traspaso" if item.is_transfer else "venta"
                raise HTTPException(
                    status_code=422,
                    detail=(
                        f"Este cambio dejaría un {operation} de {item.ticker} sin unidades "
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
    for event in expand_position_events(transactions):
        key = (event.portfolio_id, event.ticker)
        position = positions.setdefault(
            key,
            {
                "quantity": Decimal(0),
                "average_cost": Decimal(0),
                "original_average_cost": Decimal(0),
                "transferred_quantity": Decimal(0),
            },
        )
        if event.side == "BUY":
            new_quantity = position["quantity"] + event.quantity
            position["average_cost"] = (
                position["quantity"] * position["average_cost"]
                + event.quantity * event.price
            ) / new_quantity
            position["original_average_cost"] = (
                position["quantity"] * position["original_average_cost"]
                + event.quantity * event.original_price
            ) / new_quantity
            position["quantity"] = new_quantity
            if event.is_transfer:
                position["transferred_quantity"] += event.quantity
        else:
            previous_quantity = position["quantity"]
            remaining_quantity = previous_quantity - event.quantity
            remaining_ratio = max(remaining_quantity, Decimal(0)) / previous_quantity if previous_quantity > 0 else Decimal(0)
            position["quantity"] = remaining_quantity
            position["transferred_quantity"] *= remaining_ratio
            if position["quantity"] <= 0:
                position["quantity"] = Decimal(0)
                position["average_cost"] = Decimal(0)
                position["original_average_cost"] = Decimal(0)
                position["transferred_quantity"] = Decimal(0)
    return {key: value for key, value in positions.items() if value["quantity"] > 0}


def open_tickers_for_portfolio(transactions: list[Transaction], portfolio_id: int) -> set[str]:
    return {
        ticker
        for (position_portfolio_id, ticker) in calculate_positions(transactions)
        if position_portfolio_id == portfolio_id
    }

from __future__ import annotations

import os

from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session, sessionmaker

from app.models import Asset, Base, Transaction

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql+psycopg://portfolio:portfolio_dev@localhost:5432/portfolio",
)
engine = create_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


def get_db():
    with SessionLocal() as db:
        yield db


def ensure_transaction_bank_column(connection: Connection) -> None:
    transaction_columns = {
        column["name"] for column in inspect(connection).get_columns("transactions")
    }
    if "bank" not in transaction_columns:
        connection.execute(
            text("ALTER TABLE transactions ADD COLUMN bank VARCHAR(50) NOT NULL DEFAULT ''")
        )


def ensure_dividend_bank_column(connection: Connection) -> None:
    dividend_columns = {
        column["name"] for column in inspect(connection).get_columns("dividends")
    }
    if "bank" not in dividend_columns:
        connection.execute(
            text("ALTER TABLE dividends ADD COLUMN bank VARCHAR(50) NOT NULL DEFAULT ''")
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


def create_tables() -> None:
    Base.metadata.create_all(bind=engine)
    with engine.begin() as connection:
        ensure_transaction_bank_column(connection)
        ensure_dividend_bank_column(connection)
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

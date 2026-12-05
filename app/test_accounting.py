import unittest
from datetime import date
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.main import (
    Base,
    Dividend,
    Portfolio,
    Transaction,
    User,
    calculate_positions,
    delete_portfolio,
    open_tickers_for_portfolio,
    portfolio_payload,
)


def trade(portfolio_id: int, side: str, quantity: str, price: str, day: int) -> Transaction:
    return Transaction(
        portfolio_id=portfolio_id,
        ticker="ACME",
        side=side,
        quantity=Decimal(quantity),
        price=Decimal(price),
        traded_at=date(2026, 1, day),
    )


class PositionAccountingTests(unittest.TestCase):
    def test_multiple_buys_use_weighted_average_cost(self):
        positions = calculate_positions([
            trade(1, "BUY", "3", "100", 1),
            trade(1, "BUY", "2", "110", 2),
        ])

        self.assertEqual(positions[(1, "ACME")]["quantity"], Decimal("5"))
        self.assertEqual(positions[(1, "ACME")]["average_cost"], Decimal("104"))

    def test_partial_sale_preserves_cost_basis_and_full_sale_closes_position(self):
        positions = calculate_positions([
            trade(1, "BUY", "3", "100", 1),
            trade(1, "BUY", "2", "110", 2),
            trade(1, "SELL", "2", "130", 3),
        ])

        self.assertEqual(positions[(1, "ACME")]["quantity"], Decimal("3"))
        self.assertEqual(positions[(1, "ACME")]["average_cost"], Decimal("104"))

        closed = calculate_positions([
            trade(1, "BUY", "3", "100", 1),
            trade(1, "SELL", "3", "120", 2),
        ])
        self.assertEqual(closed, {})

    def test_dividend_tickers_must_have_an_open_position_in_that_portfolio(self):
        transactions = [
            trade(1, "BUY", "2", "100", 1),
            trade(1, "SELL", "2", "110", 2),
            trade(2, "BUY", "1", "120", 3),
        ]

        self.assertEqual(open_tickers_for_portfolio(transactions, 1), set())
        self.assertEqual(open_tickers_for_portfolio(transactions, 2), {"ACME"})

    def test_portfolio_payload_calculates_invested_value_market_value_and_gain(self):
        portfolio = Portfolio(id=1, name="Largo plazo", strategy="Largo plazo", currency="EUR")
        positions = {
            (1, "ACME"): {"quantity": Decimal("2"), "average_cost": Decimal("100")},
            (1, "BETA"): {"quantity": Decimal("1"), "average_cost": Decimal("200")},
        }

        payload = portfolio_payload(
            portfolio,
            positions,
            {"ACME": 110.0, "BETA": 190.0},
            {"ACME": "etf", "BETA": "accion"},
        )

        self.assertEqual(payload["invested_value"], 400.0)
        self.assertEqual(payload["value"], 410.0)
        self.assertEqual(payload["unrealized_gain"], 10.0)
        self.assertEqual(payload["positions"][0]["asset_type"], "etf")
        self.assertEqual(payload["positions"][0]["price"], 110.0)
        self.assertEqual(payload["positions"][0]["market_value"], 220.0)
        self.assertAlmostEqual(payload["positions"][0]["change_percent"], 10.0)

    def test_portfolio_gain_is_unknown_when_any_quote_is_unavailable(self):
        portfolio = Portfolio(id=1, name="Largo plazo", strategy="Largo plazo", currency="EUR")
        positions = {
            (1, "ACME"): {"quantity": Decimal("2"), "average_cost": Decimal("100")},
        }

        payload = portfolio_payload(portfolio, positions, {"ACME": None}, {})

        self.assertEqual(payload["invested_value"], 200.0)
        self.assertEqual(payload["value"], 0.0)
        self.assertIsNone(payload["unrealized_gain"])
        self.assertIsNone(payload["positions"][0]["price"])
        self.assertIsNone(payload["positions"][0]["market_value"])

    def test_delete_portfolio_removes_its_history_and_checks_ownership(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            owner = User(email="owner@example.com", password_hash="unused")
            other_user = User(email="other@example.com", password_hash="unused")
            db.add_all([owner, other_user])
            db.commit()

            portfolio = Portfolio(user_id=owner.id, name="Largo plazo", strategy="Largo plazo")
            other_portfolio = Portfolio(user_id=other_user.id, name="Dividendos", strategy="Dividendos")
            db.add_all([portfolio, other_portfolio])
            db.commit()

            db.add_all([
                Transaction(
                    user_id=owner.id,
                    portfolio_id=portfolio.id,
                    ticker="ACME",
                    side="BUY",
                    quantity=Decimal("1"),
                    price=Decimal("100"),
                    traded_at=date(2026, 1, 1),
                ),
                Dividend(
                    user_id=owner.id,
                    portfolio_id=portfolio.id,
                    ticker="ACME",
                    amount=Decimal("5"),
                    paid_at=date(2026, 2, 1),
                ),
                Transaction(
                    user_id=other_user.id,
                    portfolio_id=other_portfolio.id,
                    ticker="BETA",
                    side="BUY",
                    quantity=Decimal("1"),
                    price=Decimal("100"),
                    traded_at=date(2026, 1, 1),
                ),
                Dividend(
                    user_id=other_user.id,
                    portfolio_id=other_portfolio.id,
                    ticker="BETA",
                    amount=Decimal("5"),
                    paid_at=date(2026, 2, 1),
                ),
            ])
            db.commit()

            self.assertEqual(delete_portfolio(portfolio.id, owner, db), {"ok": True})

            self.assertIsNone(db.get(Portfolio, portfolio.id))
            self.assertIsNotNone(db.get(Portfolio, other_portfolio.id))
            self.assertEqual(db.scalar(select(func.count()).select_from(Transaction)), 1)
            self.assertEqual(db.scalar(select(func.count()).select_from(Dividend)), 1)
            with self.assertRaises(HTTPException) as error:
                delete_portfolio(other_portfolio.id, owner, db)
            self.assertEqual(error.exception.status_code, 404)
            self.assertIsNotNone(db.get(Portfolio, other_portfolio.id))
        engine.dispose()


if __name__ == "__main__":
    unittest.main()

import unittest
from datetime import date
from decimal import Decimal

from app.main import Transaction, calculate_positions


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


if __name__ == "__main__":
    unittest.main()

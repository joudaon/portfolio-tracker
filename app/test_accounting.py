import unittest
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import call, patch

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from yfinance.exceptions import YFRateLimitError

from app.main import (
    Asset,
    Base,
    Dividend,
    DividendInput,
    FundTransferInput,
    MarketAssetName,
    MarketPriceHistory,
    MarketQuote,
    PortfolioInput,
    PasswordChangeInput,
    Portfolio,
    Transaction,
    TransactionInput,
    ThemePreferenceInput,
    User,
    calculate_positions,
    change_password,
    current_asset_name,
    create_dividend,
    create_fund_transfer,
    create_transaction,
    delete_portfolio,
    delete_position,
    ensure_dividend_bank_column,
    ensure_fund_transfer_columns,
    ensure_transaction_bank_column,
    ensure_user_theme_column,
    fundamental_analysis,
    history_period_for_span,
    history_series_data,
    list_dividends,
    market_asset_names,
    me,
    list_transactions,
    overview,
    open_tickers_for_portfolio,
    analyze_ticker,
    portfolio_payload,
    password_hasher,
    portfolio_history,
    portfolio_history_data,
    resolve_asset_names,
    resolve_market_history,
    resolve_market_quotes,
    remove_transaction,
    remove_dividend,
    subtract_months,
    total_portfolio_history,
    update_auth_preferences,
    update_transaction,
    update_dividend,
)
from app.services.market_data import current_quote


def trade(portfolio_id: int, side: str, quantity: str, price: str, day: int) -> Transaction:
    return Transaction(
        portfolio_id=portfolio_id,
        ticker="ACME",
        side=side,
        quantity=Decimal(quantity),
        price=Decimal(price),
        traded_at=date(2026, 1, day),
    )


def list_transactions_as_models(db: Session, user_id: int) -> list[Transaction]:
    return list(
        db.scalars(
            select(Transaction)
            .where(Transaction.user_id == user_id)
            .order_by(Transaction.traded_at, Transaction.id)
        )
    )


class OverviewTests(unittest.TestCase):
    def test_overview_with_no_positions_returns_empty_aggregates(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            owner = User(email="owner@example.com", password_hash="unused")
            db.add(owner)
            db.commit()
            with patch("app.main.resolve_market_quotes", return_value=({}, [])):
                payload = overview(owner, db)

        self.assertEqual(payload["total_value"], 0)
        self.assertEqual(payload["portfolios"], [])
        self.assertEqual(payload["assets"], [])
        self.assertEqual(payload["asset_types"], [])
        self.assertEqual(payload["strategies"], [])
        engine.dispose()


class PasswordChangeTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://")
        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine)
        self.user = User(
            email="owner@example.com",
            password_hash=password_hasher.hash("current-secret"),
        )
        self.db.add(self.user)
        self.db.commit()

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def test_password_change_requires_the_current_password(self):
        with self.assertRaises(HTTPException) as error:
            change_password(
                PasswordChangeInput(
                    current_password="incorrect",
                    new_password="replacement-secret",
                ),
                self.user,
                self.db,
            )

        self.assertEqual(error.exception.status_code, 400)
        self.assertTrue(password_hasher.verify(self.user.password_hash, "current-secret"))

    def test_password_change_hashes_a_new_password_of_at_least_eight_characters(self):
        with self.assertRaises(ValidationError):
            PasswordChangeInput(current_password="current-secret", new_password="short")

        result = change_password(
            PasswordChangeInput(
                current_password="current-secret",
                new_password="replacement-secret",
            ),
            self.user,
            self.db,
        )

        self.assertEqual(result, {"ok": True})
        self.assertNotEqual(self.user.password_hash, "replacement-secret")
        self.assertTrue(password_hasher.verify(self.user.password_hash, "replacement-secret"))


class FundamentalAnalysisTests(unittest.TestCase):
    def test_analysis_maps_fundamentals_and_caches_provider_data(self):
        provider_info = {
            "longName": "Example Holdings",
            "currency": "USD",
            "regularMarketPrice": 123.45,
            "trailingPE": 18.2,
            "dividendYield": 0.025,
            "marketCap": 1_500_000_000,
            "fiftyTwoWeekLow": 90.0,
            "fiftyTwoWeekHigh": 130.0,
            "profitMargins": float("nan"),
            "sector": "Technology",
        }
        with patch("app.services.market_data._fundamental_cache", {}):
            with patch("app.services.market_data.yf.Ticker") as ticker_factory:
                ticker_factory.return_value.get_info.return_value = provider_info

                result = fundamental_analysis("EXMP")
                cached_result = fundamental_analysis("EXMP")

        self.assertEqual(result["name"], "Example Holdings")
        self.assertEqual(result["price"], 123.45)
        self.assertEqual(result["trailing_pe"], 18.2)
        self.assertEqual(result["dividend_yield"], 0.025)
        self.assertEqual(result["market_cap"], 1_500_000_000)
        self.assertIsNone(result["profit_margin"])
        self.assertFalse(result["stale"])
        self.assertEqual(cached_result["retrieved_at"], result["retrieved_at"])
        ticker_factory.assert_called_once_with("EXMP")

    def test_analysis_uses_recent_stale_cache_when_yahoo_rate_limits(self):
        cached_data = {
            "ticker": "EXMP",
            "retrieved_at": "2026-12-05T12:00:00+00:00",
            "stale": False,
        }
        with patch(
            "app.services.market_data._fundamental_cache",
            {"EXMP": (99.0, cached_data)},
        ):
            with patch("app.services.market_data._fundamental_retry_after", 0.0):
                with patch("app.services.market_data.time.monotonic", return_value=1000.0):
                    with patch("app.services.market_data.yf.Ticker") as ticker_factory:
                        ticker_factory.return_value.get_info.side_effect = YFRateLimitError
                        result = fundamental_analysis("EXMP")
                        cached_result = fundamental_analysis("EXMP")

        self.assertTrue(result["stale"])
        self.assertTrue(cached_result["stale"])
        self.assertFalse(cached_data["stale"])
        ticker_factory.assert_called_once_with("EXMP")

    def test_analysis_returns_none_for_tickers_without_fundamental_data(self):
        with patch("app.services.market_data._fundamental_cache", {}):
            with patch("app.services.market_data.yf.Ticker") as ticker_factory:
                ticker_factory.return_value.get_info.return_value = {}
                self.assertIsNone(fundamental_analysis("UNKNOWN"))

    def test_analysis_endpoint_validates_tickers_and_surfaces_rate_limits(self):
        user = User(email="owner@example.com", password_hash="unused")
        with patch("app.main.fundamental_analysis") as provider:
            with self.assertRaises(HTTPException) as invalid_error:
                analyze_ticker("BAD!", user)
            provider.assert_not_called()
        self.assertEqual(invalid_error.exception.status_code, 422)

        expected = {"ticker": "AAPL", "price": 123.45}
        with patch("app.main.fundamental_analysis", return_value=expected) as provider:
            self.assertEqual(analyze_ticker("aapl", user), expected)
            provider.assert_called_once_with("AAPL")

        with patch("app.main.fundamental_analysis", side_effect=YFRateLimitError):
            with self.assertRaises(HTTPException) as rate_limit_error:
                analyze_ticker("AAPL", user)
        self.assertEqual(rate_limit_error.exception.status_code, 503)


class AssetNameTests(unittest.TestCase):
    def test_yahoo_long_name_is_cached_by_ticker(self):
        with patch("app.services.market_data._asset_name_cache", {}):
            with patch("app.services.market_data.yf.Ticker") as ticker_factory:
                ticker_factory.return_value.get_info.return_value = {
                    "longName": "Iberdrola, S.A.",
                    "shortName": "Iberdrola",
                }

                self.assertEqual(current_asset_name("IBE.MC"), "Iberdrola, S.A.")
                self.assertEqual(current_asset_name("IBE.MC"), "Iberdrola, S.A.")

                ticker_factory.assert_called_once_with("IBE.MC")
                ticker_factory.return_value.get_info.assert_called_once_with()

    def test_yahoo_short_name_is_used_when_long_name_is_missing(self):
        with patch("app.services.market_data._asset_name_cache", {}):
            with patch("app.services.market_data.yf.Ticker") as ticker_factory:
                ticker_factory.return_value.get_info.return_value = {
                    "shortName": "Iberdrola",
                }

                self.assertEqual(current_asset_name("IBE.MC"), "Iberdrola")

    def test_yahoo_rate_limit_pauses_name_requests(self):
        with patch("app.services.market_data._asset_name_cache", {}):
            with patch("app.services.market_data._asset_name_retry_after", 0.0):
                with patch("app.services.market_data.yf.Ticker", side_effect=YFRateLimitError):
                    self.assertIsNone(current_asset_name("IBE.MC"))
                with patch("app.services.market_data.yf.Ticker") as ticker_factory:
                    self.assertIsNone(current_asset_name("SAN.MC"))
                    ticker_factory.assert_not_called()

    def test_resolved_names_omit_unavailable_tickers(self):
        names = {"IBE.MC": "Iberdrola, S.A.", "UNKNOWN": None}
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            with patch("app.services.market_data.current_asset_name", side_effect=names.get):
                self.assertEqual(
                    resolve_asset_names(["UNKNOWN", "IBE.MC", "IBE.MC"], db),
                    {"IBE.MC": "Iberdrola, S.A."},
                )
            saved_name = db.get(MarketAssetName, "IBE.MC")
            self.assertEqual(saved_name.name, "Iberdrola, S.A.")
            with patch("app.services.market_data.current_asset_name", side_effect=AssertionError):
                self.assertEqual(
                    resolve_asset_names(["IBE.MC"], db),
                    {"IBE.MC": "Iberdrola, S.A."},
                )
            saved_name.updated_at = datetime.now(timezone.utc) - timedelta(days=2)
            db.flush()
            with patch("app.services.market_data.current_asset_name", return_value=None):
                self.assertEqual(
                    resolve_asset_names(["IBE.MC"], db),
                    {"IBE.MC": "Iberdrola, S.A."},
                )
        engine.dispose()


    def test_asset_names_endpoint_only_resolves_the_current_users_assets(self):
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
            owner_portfolio = Portfolio(user_id=owner.id, name="Largo plazo", strategy="Largo plazo")
            other_portfolio = Portfolio(user_id=other_user.id, name="Otra", strategy="Otra")
            db.add_all([owner_portfolio, other_portfolio])
            db.commit()
            db.add_all([
                Transaction(
                    user_id=owner.id,
                    portfolio_id=owner_portfolio.id,
                    ticker="IBE.MC",
                    side="BUY",
                    quantity=Decimal("1"),
                    price=Decimal("100"),
                    traded_at=date(2026, 1, 1),
                ),
                Transaction(
                    user_id=other_user.id,
                    portfolio_id=other_portfolio.id,
                    ticker="NVDA",
                    side="BUY",
                    quantity=Decimal("1"),
                    price=Decimal("100"),
                    traded_at=date(2026, 1, 1),
                ),
                Dividend(
                    user_id=owner.id,
                    portfolio_id=owner_portfolio.id,
                    ticker="SAN.MC",
                    amount=Decimal("5"),
                    paid_at=date(2026, 2, 1),
                ),
            ])
            db.commit()
            names = {
                "IBE.MC": "Iberdrola, S.A.",
                "SAN.MC": "Banco Santander, S.A.",
            }
            with patch("app.services.market_data._asset_name_retry_after", 0.0):
                with patch("app.main.resolve_asset_names", return_value=names) as resolve:
                    payload = market_asset_names(owner, db)

            self.assertEqual(payload["names"]["IBE.MC"], "Iberdrola, S.A.")
            self.assertEqual(payload["unavailable_tickers"], [])
            self.assertEqual(payload["retry_after_seconds"], 0)
            resolve.assert_called_once_with(["IBE.MC", "SAN.MC"], db)
        engine.dispose()


class MarketQuoteTests(unittest.TestCase):
    def test_current_quote_uses_latest_intraday_price(self):
        today = date.today()
        with patch("app.services.market_data._quote_cache", {}):
            with patch(
                "app.services.market_data.history_in_euros",
                return_value={today: 13.42},
            ) as history:
                self.assertEqual(current_quote("0P0001XF3Z.F"), 13.42)

        history.assert_called_once_with("0P0001XF3Z.F", "5d", interval="5m")

    def test_current_quote_falls_back_to_daily_price_without_intraday_data(self):
        today = date.today()
        with patch("app.services.market_data._quote_cache", {}):
            with patch(
                "app.services.market_data.history_in_euros",
                side_effect=[{}, {today: 13.40}],
            ) as history:
                self.assertEqual(current_quote("0P0001XF3Z.F"), 13.40)

        self.assertEqual(
            history.call_args_list,
            [
                call("0P0001XF3Z.F", "5d", interval="5m"),
                call("0P0001XF3Z.F", "5d"),
            ],
        )


class CustomFieldInputTests(unittest.TestCase):
    def test_custom_bank_names_are_trimmed_for_transactions_and_dividends(self):
        transaction = TransactionInput(
            portfolio_id=1,
            ticker="ACME",
            side="BUY",
            asset_type="accion",
            bank=" Banco local ",
            quantity=Decimal("1"),
            price=Decimal("10"),
            traded_at=date(2026, 12, 1),
        )
        dividend = DividendInput(
            portfolio_id=1,
            ticker="ACME",
            bank=" Banco local ",
            amount=Decimal("1"),
            paid_at=date(2026, 12, 1),
        )

        self.assertEqual(transaction.bank, "Banco local")
        self.assertEqual(dividend.bank, "Banco local")

    def test_custom_strategy_is_accepted_and_trimmed(self):
        portfolio = PortfolioInput(name="Mi cartera", strategy="  Mi estrategia  ")
        self.assertEqual(portfolio.strategy, "Mi estrategia")

    def test_transaction_bank_cannot_be_blank(self):
        with self.assertRaises(ValidationError):
            TransactionInput(
                portfolio_id=1,
                ticker="ACME",
                side="BUY",
                asset_type="accion",
                bank="   ",
                quantity=Decimal("1"),
                price=Decimal("10"),
                traded_at=date(2026, 12, 1),
            )


class DividendManagementTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine)
        self.owner = User(email="owner@example.com", password_hash="unused")
        self.other_user = User(email="other@example.com", password_hash="unused")
        self.db.add_all([self.owner, self.other_user])
        self.db.commit()
        self.portfolio = Portfolio(
            user_id=self.owner.id,
            name="Dividendos",
            strategy="Dividendos",
        )
        self.empty_portfolio = Portfolio(
            user_id=self.owner.id,
            name="Largo plazo",
            strategy="Largo plazo",
        )
        self.other_portfolio = Portfolio(
            user_id=self.other_user.id,
            name="Otra",
            strategy="Otra",
        )
        self.db.add_all([self.portfolio, self.empty_portfolio, self.other_portfolio])
        self.db.commit()
        self.dividend = Dividend(
            user_id=self.owner.id,
            portfolio_id=self.portfolio.id,
            ticker="ACME",
            amount=Decimal("5"),
            paid_at=date(2026, 2, 1),
            notes="Original",
        )
        self.other_dividend = Dividend(
            user_id=self.other_user.id,
            portfolio_id=self.other_portfolio.id,
            ticker="BETA",
            amount=Decimal("3"),
            paid_at=date(2026, 2, 2),
        )
        self.db.add_all([self.dividend, self.other_dividend])
        self.db.add_all([
            Transaction(
                user_id=self.owner.id,
                portfolio_id=self.portfolio.id,
                ticker="ACME",
                side="BUY",
                quantity=Decimal("1"),
                price=Decimal("100"),
                traded_at=date(2026, 1, 1),
            ),
            Transaction(
                user_id=self.owner.id,
                portfolio_id=self.portfolio.id,
                ticker="ACME",
                side="SELL",
                quantity=Decimal("1"),
                price=Decimal("110"),
                traded_at=date(2026, 1, 2),
            ),
        ])
        self.db.commit()

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def test_editing_same_closed_position_updates_dividend_details(self):
        result = update_dividend(
            self.dividend.id,
            DividendInput(
                portfolio_id=self.portfolio.id,
                ticker="acme",
                bank="MyInvestor",
                amount=Decimal("7.5"),
                paid_at=date(2026, 3, 1),
                notes="  Corregido  ",
            ),
            self.owner,
            self.db,
        )

        updated = self.db.get(Dividend, self.dividend.id)
        self.assertEqual(result, {"id": self.dividend.id})
        self.assertEqual(updated.ticker, "ACME")
        self.assertEqual(updated.bank, "MyInvestor")
        self.assertEqual(updated.amount, Decimal("7.5"))
        self.assertEqual(updated.paid_at, date(2026, 3, 1))
        self.assertEqual(updated.notes, "Corregido")

    def test_new_dividend_persists_a_custom_bank(self):
        self.db.add(Transaction(
            user_id=self.owner.id,
            portfolio_id=self.empty_portfolio.id,
            ticker="BETA",
            side="BUY",
            quantity=Decimal("1"),
            price=Decimal("50"),
            traded_at=date(2026, 1, 1),
        ))
        self.db.commit()

        result = create_dividend(
            DividendInput(
                portfolio_id=self.empty_portfolio.id,
                ticker="BETA",
                bank="Banco personalizado",
                amount=Decimal("4"),
                paid_at=date(2026, 2, 1),
            ),
            self.owner,
            self.db,
        )

        self.assertEqual(self.db.get(Dividend, result["id"]).bank, "Banco personalizado")
        self.assertEqual(
            next(item for item in list_dividends(self.owner, self.db) if item["id"] == result["id"])["bank"],
            "Banco personalizado",
        )

    def test_editing_dividend_cannot_move_it_to_a_portfolio_without_an_open_position(self):
        with self.assertRaises(HTTPException) as error:
            update_dividend(
                self.dividend.id,
                DividendInput(
                    portfolio_id=self.empty_portfolio.id,
                    ticker="ACME",
                    amount=Decimal("7"),
                    paid_at=date(2026, 3, 1),
                ),
                self.owner,
                self.db,
            )

        self.assertEqual(error.exception.status_code, 422)
        self.assertEqual(self.db.get(Dividend, self.dividend.id).portfolio_id, self.portfolio.id)

    def test_dividend_deletion_is_scoped_to_its_owner(self):
        with self.assertRaises(HTTPException) as error:
            remove_dividend(self.other_dividend.id, self.owner, self.db)
        self.assertEqual(error.exception.status_code, 404)
        self.assertIsNotNone(self.db.get(Dividend, self.other_dividend.id))

        self.assertEqual(remove_dividend(self.dividend.id, self.owner, self.db), {"ok": True})
        self.assertIsNone(self.db.get(Dividend, self.dividend.id))


class PositionAccountingTests(unittest.TestCase):
    def test_transaction_bank_is_validated_persisted_and_returned(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            owner = User(email="owner@example.com", password_hash="unused")
            db.add(owner)
            db.commit()
            portfolio = Portfolio(user_id=owner.id, name="Largo plazo", strategy="Largo plazo")
            db.add(portfolio)
            db.commit()
            movement = TransactionInput(
                portfolio_id=portfolio.id,
                ticker="ACME",
                side="BUY",
                asset_type="accion",
                bank="ING",
                quantity=Decimal("2"),
                price=Decimal("100"),
                traded_at=date.today(),
            )

            create_transaction(movement, owner, db)

            self.assertEqual(list_transactions(owner, db)[0]["bank"], "ING")
            custom_movement = TransactionInput(
                portfolio_id=portfolio.id,
                ticker="BETA",
                side="BUY",
                asset_type="accion",
                bank="Broker local",
                quantity=Decimal("1"),
                price=Decimal("10"),
                traded_at=date.today(),
            )
            create_transaction(custom_movement, owner, db)
            transactions = {item["ticker"]: item["bank"] for item in list_transactions(owner, db)}
            self.assertEqual(transactions["BETA"], "Broker local")
        engine.dispose()

    def test_transaction_edits_and_deletes_preserve_valid_lot_sequences_and_user_scope(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        first_day = date.today() - timedelta(days=2)
        second_day = first_day + timedelta(days=1)
        with Session(engine) as db:
            owner = User(email="owner@example.com", password_hash="unused")
            other_user = User(email="other@example.com", password_hash="unused")
            db.add_all([owner, other_user])
            db.commit()
            portfolio = Portfolio(user_id=owner.id, name="Largo plazo", strategy="Largo plazo")
            other_portfolio = Portfolio(user_id=other_user.id, name="Otra", strategy="Otra")
            db.add_all([portfolio, other_portfolio])
            db.commit()
            purchase = Transaction(
                user_id=owner.id,
                portfolio_id=portfolio.id,
                ticker="ACME",
                side="BUY",
                quantity=Decimal("5"),
                price=Decimal("100"),
                traded_at=first_day,
            )
            sale = Transaction(
                user_id=owner.id,
                portfolio_id=portfolio.id,
                ticker="ACME",
                side="SELL",
                quantity=Decimal("3"),
                price=Decimal("120"),
                traded_at=second_day,
            )
            other_purchase = Transaction(
                user_id=other_user.id,
                portfolio_id=other_portfolio.id,
                ticker="ACME",
                side="BUY",
                quantity=Decimal("1"),
                price=Decimal("100"),
                traded_at=first_day,
            )
            db.add_all([purchase, sale, other_purchase])
            db.commit()
            purchase_id, sale_id, other_purchase_id = purchase.id, sale.id, other_purchase.id
            edited_purchase = TransactionInput(
                portfolio_id=portfolio.id,
                ticker="ACME",
                side="BUY",
                asset_type="accion",
                bank="ING",
                quantity=Decimal("2"),
                price=Decimal("95"),
                traded_at=first_day,
            )
            with self.assertRaises(HTTPException) as invalid_edit:
                update_transaction(purchase_id, edited_purchase, owner, db)
            self.assertEqual(invalid_edit.exception.status_code, 422)
            self.assertEqual(db.get(Transaction, purchase_id).quantity, Decimal("5"))

            edited_purchase.quantity = Decimal("4")
            update_transaction(purchase_id, edited_purchase, owner, db)
            self.assertEqual(db.get(Transaction, purchase_id).bank, "ING")
            with self.assertRaises(HTTPException) as invalid_delete:
                remove_transaction(purchase_id, owner, db)
            self.assertEqual(invalid_delete.exception.status_code, 422)
            with self.assertRaises(HTTPException) as wrong_owner:
                remove_transaction(other_purchase_id, owner, db)
            self.assertEqual(wrong_owner.exception.status_code, 404)

            remove_transaction(sale_id, owner, db)
            remove_transaction(purchase_id, owner, db)
            self.assertEqual(list_transactions(owner, db), [])
        engine.dispose()

    def test_global_history_combines_matching_tickers_across_portfolios(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        first_day = date.today() - timedelta(days=2)
        second_day = first_day + timedelta(days=1)
        transactions = [
            Transaction(
                portfolio_id=1,
                ticker="ACME",
                side="BUY",
                quantity=Decimal("2"),
                price=Decimal("10"),
                traded_at=first_day,
            ),
            Transaction(
                portfolio_id=2,
                ticker="ACME",
                side="BUY",
                quantity=Decimal("3"),
                price=Decimal("11"),
                traded_at=first_day,
            ),
        ]
        with Session(engine) as db:
            with patch(
                "app.services.history.resolve_market_history",
                return_value=({first_day: 10.0, second_day: 12.0}, False),
            ):
                history = portfolio_history_data(transactions, 30, db)

        self.assertEqual(
            history["points"],
            [
                {"date": first_day.isoformat(), "value": 50.0},
                {"date": second_day.isoformat(), "value": 60.0},
            ],
        )
        engine.dispose()

    def test_global_history_can_be_grouped_by_asset_ticker_and_portfolio(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        first_day = date.today() - timedelta(days=2)
        second_day = first_day + timedelta(days=1)
        price_history = {
            "ACME": {first_day: 10.0, second_day: 12.0},
            "BETA": {first_day: 5.0, second_day: 6.0},
        }
        with Session(engine) as db:
            owner = User(email="owner@example.com", password_hash="unused")
            db.add(owner)
            db.commit()
            long_term = Portfolio(user_id=owner.id, name="Largo plazo", strategy="Largo plazo")
            dividends = Portfolio(user_id=owner.id, name="Dividendos", strategy="Dividendos")
            db.add_all([long_term, dividends])
            db.commit()
            db.add_all([
                Asset(user_id=owner.id, ticker="ACME", asset_type="accion"),
                Asset(user_id=owner.id, ticker="BETA", asset_type="etf"),
                Transaction(
                    user_id=owner.id,
                    portfolio_id=long_term.id,
                    ticker="ACME",
                    side="BUY",
                    quantity=Decimal("2"),
                    price=Decimal("10"),
                    traded_at=first_day,
                ),
                Transaction(
                    user_id=owner.id,
                    portfolio_id=dividends.id,
                    ticker="ACME",
                    side="BUY",
                    quantity=Decimal("3"),
                    price=Decimal("10"),
                    traded_at=first_day,
                ),
                Transaction(
                    user_id=owner.id,
                    portfolio_id=dividends.id,
                    ticker="BETA",
                    side="BUY",
                    quantity=Decimal("1"),
                    price=Decimal("5"),
                    traded_at=first_day,
                ),
            ])
            db.commit()

            def resolve_history(ticker, period, start, end, session):
                return price_history[ticker], False

            with patch("app.services.history.resolve_market_history", side_effect=resolve_history):
                by_portfolio = total_portfolio_history(
                    "custom", "portfolio", first_day, second_day, owner, db
                )
                by_asset_type = total_portfolio_history(
                    "custom", "asset_type", first_day, second_day, owner, db
                )
                by_ticker = total_portfolio_history(
                    "custom", "ticker", first_day, second_day, owner, db
                )

        self.assertEqual(
            {item["name"]: item["points"][-1]["value"] for item in by_portfolio["series"]},
            {"Dividendos": 42.0, "Largo plazo": 24.0},
        )
        self.assertEqual(
            {item["name"]: item["points"][-1]["value"] for item in by_asset_type["series"]},
            {"Acción": 60.0, "ETF": 6.0},
        )
        self.assertEqual(
            {item["name"]: item["points"][-1]["value"] for item in by_ticker["series"]},
            {"ACME": 60.0, "BETA": 6.0},
        )
        self.assertEqual(by_portfolio["points"][-1]["value"], 66.0)
        engine.dispose()

    def test_portfolio_history_returns_historical_invested_cost_after_buy_and_sale(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        first_day = date.today() - timedelta(days=3)
        second_day = first_day + timedelta(days=1)
        third_day = second_day + timedelta(days=1)
        with Session(engine) as db:
            owner = User(email="owner@example.com", password_hash="unused")
            db.add(owner)
            db.commit()
            portfolio = Portfolio(user_id=owner.id, name="Largo plazo", strategy="Largo plazo")
            db.add(portfolio)
            db.commit()
            db.add_all([
                Transaction(
                    user_id=owner.id,
                    portfolio_id=portfolio.id,
                    ticker="ACME",
                    side="BUY",
                    quantity=Decimal("10"),
                    price=Decimal("10"),
                    traded_at=first_day,
                ),
                Transaction(
                    user_id=owner.id,
                    portfolio_id=portfolio.id,
                    ticker="ACME",
                    side="BUY",
                    quantity=Decimal("10"),
                    price=Decimal("20"),
                    traded_at=second_day,
                ),
                Transaction(
                    user_id=owner.id,
                    portfolio_id=portfolio.id,
                    ticker="ACME",
                    side="SELL",
                    quantity=Decimal("5"),
                    price=Decimal("20"),
                    traded_at=third_day,
                ),
            ])
            db.commit()
            prices = {
                first_day: 10.0,
                second_day: 15.0,
                third_day: 20.0,
            }
            with patch(
                "app.services.history.resolve_market_history",
                return_value=(prices, False),
            ):
                history = portfolio_history(
                    portfolio.id,
                    "custom",
                    "total",
                    first_day,
                    third_day,
                    None,
                    owner,
                    db,
                )

        self.assertEqual(
            [point["value"] for point in history["series"][0]["invested_points"]],
            [100.0, 300.0, 225.0],
        )
        self.assertEqual(
            [point["value"] for point in history["series"][0]["points"]],
            [100.0, 300.0, 300.0],
        )
        engine.dispose()

    def test_portfolio_history_supports_custom_ranges_and_ticker_series(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        first_day = date.today() - timedelta(days=2)
        second_day = first_day + timedelta(days=1)
        prices = {
            "ACME": {first_day: 10.0, second_day: 12.0},
            "BETA": {first_day: 5.0, second_day: 6.0},
        }
        intervals = []
        with Session(engine) as db:
            owner = User(email="owner@example.com", password_hash="unused")
            db.add(owner)
            db.commit()
            selected = Portfolio(user_id=owner.id, name="Largo plazo", strategy="Largo plazo")
            other = Portfolio(user_id=owner.id, name="Dividendos", strategy="Dividendos")
            db.add_all([selected, other])
            db.commit()
            db.add_all([
                Asset(user_id=owner.id, ticker="ACME", asset_type="accion"),
                Asset(user_id=owner.id, ticker="BETA", asset_type="etf"),
                Transaction(
                    user_id=owner.id,
                    portfolio_id=selected.id,
                    ticker="ACME",
                    side="BUY",
                    quantity=Decimal("2"),
                    price=Decimal("10"),
                    traded_at=first_day,
                ),
                Transaction(
                    user_id=owner.id,
                    portfolio_id=selected.id,
                    ticker="BETA",
                    side="BUY",
                    quantity=Decimal("1"),
                    price=Decimal("5"),
                    traded_at=first_day,
                ),
                Transaction(
                    user_id=owner.id,
                    portfolio_id=other.id,
                    ticker="ACME",
                    side="BUY",
                    quantity=Decimal("10"),
                    price=Decimal("10"),
                    traded_at=first_day,
                ),
            ])
            db.commit()

            def resolve_history(ticker, period, start, end, session):
                intervals.append((period, start, end))
                return prices[ticker], False

            with patch("app.services.history.resolve_market_history", side_effect=resolve_history):
                history = portfolio_history(
                    selected.id,
                    "custom",
                    "ticker",
                    first_day,
                    second_day,
                    None,
                    owner,
                    db,
                )
                all_history = portfolio_history(
                    selected.id,
                    "all",
                    "total",
                    None,
                    None,
                    None,
                    owner,
                    db,
                )
                with self.assertRaises(HTTPException) as invalid_range:
                    portfolio_history(
                        selected.id,
                        "custom",
                        "total",
                        first_day,
                        date.today() + timedelta(days=1),
                        None,
                        owner,
                        db,
                    )

        self.assertEqual(
            {item["name"]: item["points"][-1]["value"] for item in history["series"]},
            {"ACME": 24.0, "BETA": 6.0},
        )
        self.assertEqual(history["points"][-1]["value"], 30.0)
        self.assertEqual(all_history["points"][-1]["date"], second_day.isoformat())
        self.assertEqual(intervals[0][1:], (first_day, second_day))
        self.assertEqual(intervals[-1][1:], (first_day, date.today()))
        self.assertEqual(invalid_range.exception.status_code, 422)
        engine.dispose()

    def test_global_history_supports_ytd_all_and_custom_ranges(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        today = date.today()
        first_day = today - timedelta(days=5)
        custom_start = first_day - timedelta(days=2)
        custom_end = today - timedelta(days=1)
        with Session(engine) as db:
            owner = User(email="owner@example.com", password_hash="unused")
            db.add(owner)
            db.commit()
            portfolio = Portfolio(user_id=owner.id, name="Largo plazo", strategy="Largo plazo")
            db.add(portfolio)
            db.commit()
            db.add(Transaction(
                user_id=owner.id,
                portfolio_id=portfolio.id,
                ticker="ACME",
                side="BUY",
                quantity=Decimal("2"),
                price=Decimal("10"),
                traded_at=first_day,
            ))
            db.commit()
            intervals = []

            def resolve_history(ticker, period, start, end, session):
                intervals.append((period, start, end))
                return {end: 10.0}, False

            with patch("app.services.history.resolve_market_history", side_effect=resolve_history):
                ytd = total_portfolio_history("ytd", "total", None, None, owner, db)
                all_time = total_portfolio_history("all", "total", None, None, owner, db)
                three_months = total_portfolio_history(
                    "3months", "total", None, None, owner, db
                )
                six_months = total_portfolio_history(
                    "6months", "total", None, None, owner, db
                )
                one_year = total_portfolio_history("year", "total", None, None, owner, db)
                custom = total_portfolio_history(
                    "custom", "total", custom_start, custom_end, owner, db
                )
                with self.assertRaises(HTTPException) as future_range:
                    total_portfolio_history(
                        "custom", "total", custom_start, today + timedelta(days=1), owner, db
                    )

        self.assertEqual(ytd["points"][-1]["date"], today.isoformat())
        self.assertEqual(all_time["points"][-1]["date"], today.isoformat())
        self.assertEqual(custom["points"][-1]["date"], custom_end.isoformat())
        self.assertEqual(subtract_months(date(2024, 8, 31), 6), date(2024, 2, 29))
        expected_ranges = [
            (today.replace(month=1, day=1), today),
            (first_day, today),
            (subtract_months(today, 3), today),
            (subtract_months(today, 6), today),
            (subtract_months(today, 12), today),
            (custom_start, custom_end),
        ]
        self.assertEqual(
            intervals,
            [
                (history_period_for_span(start, end), start, end)
                for start, end in expected_ranges
            ],
        )
        self.assertEqual(future_range.exception.status_code, 422)
        engine.dispose()

    def test_existing_transactions_get_an_idempotent_bank_column_migration(self):
        engine = create_engine("sqlite://")
        with engine.begin() as connection:
            connection.execute(text("CREATE TABLE transactions (id INTEGER PRIMARY KEY, ticker TEXT)"))
            connection.execute(text("INSERT INTO transactions (id, ticker) VALUES (1, 'ACME')"))
            ensure_transaction_bank_column(connection)
            ensure_transaction_bank_column(connection)

            self.assertEqual(
                connection.execute(text("SELECT bank FROM transactions WHERE id = 1")).scalar_one(),
                "",
            )
            self.assertEqual(
                connection.execute(text("SELECT ticker FROM transactions WHERE id = 1")).scalar_one(),
                "ACME",
            )
        engine.dispose()

    def test_existing_dividends_get_an_idempotent_bank_column_migration(self):
        engine = create_engine("sqlite://")
        with engine.begin() as connection:
            connection.execute(text(
                "CREATE TABLE dividends (id INTEGER PRIMARY KEY, notes TEXT NOT NULL)"
            ))
            connection.execute(text(
                "INSERT INTO dividends (id, notes) VALUES (1, 'Existing payment')"
            ))
            ensure_dividend_bank_column(connection)
            ensure_dividend_bank_column(connection)

            self.assertEqual(
                connection.execute(
                    text("SELECT bank FROM dividends WHERE id = 1")
                ).scalar_one(),
                "",
            )
        engine.dispose()

    def test_existing_transactions_get_idempotent_fund_transfer_columns(self):
        engine = create_engine("sqlite://")
        with engine.begin() as connection:
            connection.execute(text(
                "CREATE TABLE transactions (id INTEGER PRIMARY KEY, ticker TEXT)"
            ))
            connection.execute(text(
                "INSERT INTO transactions (id, ticker) VALUES (1, 'ACME')"
            ))
            ensure_fund_transfer_columns(connection)
            ensure_fund_transfer_columns(connection)

            columns = {
                column[1]
                for column in connection.exec_driver_sql("PRAGMA table_info(transactions)")
            }
            self.assertTrue({
                "target_ticker", "target_quantity", "transfer_value",
            }.issubset(columns))
            self.assertEqual(
                connection.execute(
                    text("SELECT ticker, target_ticker FROM transactions WHERE id = 1")
                ).one(),
                ("ACME", None),
            )
        engine.dispose()

    def test_existing_users_get_an_idempotent_theme_preference_migration(self):
        engine = create_engine("sqlite://")
        with engine.begin() as connection:
            connection.execute(text(
                "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL)"
            ))
            connection.execute(text(
                "INSERT INTO users (id, email) VALUES (1, 'owner@example.com')"
            ))
            ensure_user_theme_column(connection)
            ensure_user_theme_column(connection)

            self.assertEqual(
                connection.execute(
                    text("SELECT theme_preference FROM users WHERE id = 1")
                ).scalar_one(),
                "light",
            )
        engine.dispose()

    def test_theme_preference_is_saved_and_returned_for_the_user(self):
        engine = create_engine("sqlite://")
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            user = User(email="owner@example.com", password_hash="unused")
            db.add(user)
            db.commit()
            result = update_auth_preferences(
                ThemePreferenceInput(theme_preference="dark"),
                user,
                db,
            )
            db.expire(user)

            self.assertEqual(result, {"theme_preference": "dark"})
            self.assertEqual(me(user)["theme_preference"], "dark")
            with self.assertRaises(ValidationError):
                ThemePreferenceInput(theme_preference="sepia")
        engine.dispose()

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
            dividends_received=20.0,
        )

        self.assertEqual(payload["invested_value"], 400.0)
        self.assertEqual(payload["value"], 410.0)
        self.assertEqual(payload["unrealized_gain"], 10.0)
        self.assertAlmostEqual(payload["unrealized_gain_percent"], 2.5)
        self.assertEqual(payload["dividends_received"], 20.0)
        self.assertEqual(payload["total_return"], 30.0)
        self.assertAlmostEqual(payload["total_return_percent"], 7.5)
        self.assertEqual(payload["positions"][0]["asset_type"], "etf")
        self.assertEqual(payload["positions"][0]["price"], 110.0)
        self.assertEqual(payload["positions"][0]["market_value"], 220.0)
        self.assertAlmostEqual(payload["positions"][0]["change_percent"], 10.0)

    def test_last_successful_quote_is_used_when_provider_is_unavailable(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            with patch("app.services.market_data.current_quote", return_value=123.45):
                quotes, stale = resolve_market_quotes(["ACME"], db)
            db.commit()
            self.assertEqual(quotes, {"ACME": 123.45})
            self.assertEqual(stale, [])

            with patch("app.services.market_data.current_quote", return_value=None):
                quotes, stale = resolve_market_quotes(["ACME"], db)

            self.assertEqual(quotes, {"ACME": 123.45})
            self.assertEqual(stale, ["ACME"])
            self.assertEqual(db.get(MarketQuote, "ACME").price_eur, Decimal("123.45000000"))

    def test_persisted_price_history_is_used_when_provider_fails(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        start = date.today() - timedelta(days=15)
        end = date.today()
        fetched = {
            start + timedelta(days=2): 101.25,
            start + timedelta(days=5): 103.5,
        }
        with Session(engine) as db:
            with patch("app.services.market_data.history_in_euros", return_value=fetched):
                prices, stale = resolve_market_history("ACME", "30d", start, end, db)
            db.commit()
            self.assertEqual(prices, fetched)
            self.assertFalse(stale)
            self.assertEqual(
                db.scalar(select(func.count()).select_from(MarketPriceHistory)), 2
            )

            with patch("app.services.market_data._history_cache", {}):
                with patch("app.services.market_data.history_in_euros", side_effect=RuntimeError("provider unavailable")):
                    prices, stale = resolve_market_history("ACME", "30d", start, end, db)

            self.assertEqual(prices, fetched)
            self.assertTrue(stale)
        engine.dispose()

    def test_portfolio_gain_is_partial_when_some_quotes_are_unavailable(self):
        portfolio = Portfolio(id=1, name="Largo plazo", strategy="Largo plazo", currency="EUR")
        positions = {
            (1, "ACME"): {"quantity": Decimal("2"), "average_cost": Decimal("100")},
            (1, "BETA"): {"quantity": Decimal("1"), "average_cost": Decimal("50")},
        }

        payload = portfolio_payload(portfolio, positions, {"ACME": 110.0, "BETA": None}, {})

        self.assertEqual(payload["invested_value"], 250.0)
        self.assertEqual(payload["value"], 220.0)
        self.assertEqual(payload["unrealized_gain"], 20.0)
        self.assertAlmostEqual(payload["unrealized_gain_percent"], 10.0)
        self.assertEqual(payload["total_return"], 20.0)
        self.assertAlmostEqual(payload["total_return_percent"], 8.0)
        self.assertFalse(payload["profitability_complete"])
        self.assertIsNone(payload["positions"][1]["price"])
        self.assertIsNone(payload["positions"][1]["market_value"])

    def test_profitability_is_unknown_when_no_positions_have_a_quote(self):
        portfolio = Portfolio(id=1, name="Largo plazo", strategy="Largo plazo", currency="EUR")
        positions = {
            (1, "ACME"): {"quantity": Decimal("2"), "average_cost": Decimal("100")},
        }

        payload = portfolio_payload(portfolio, positions, {"ACME": None}, {})

        self.assertIsNone(payload["unrealized_gain"])
        self.assertFalse(payload["profitability_complete"])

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

    def test_delete_position_removes_only_selected_portfolio_history(self):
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

            target = Portfolio(user_id=owner.id, name="Largo plazo", strategy="Largo plazo")
            same_ticker_elsewhere = Portfolio(user_id=owner.id, name="Dividendos", strategy="Dividendos")
            other_users_portfolio = Portfolio(user_id=other_user.id, name="Otra", strategy="Otra")
            db.add_all([target, same_ticker_elsewhere, other_users_portfolio])
            db.commit()

            db.add_all([
                Asset(user_id=owner.id, ticker="ACME", asset_type="accion"),
                Transaction(user_id=owner.id, portfolio_id=target.id, ticker="ACME", side="BUY", quantity=Decimal("2"), price=Decimal("100"), traded_at=date(2026, 1, 1)),
                Dividend(user_id=owner.id, portfolio_id=target.id, ticker="ACME", amount=Decimal("5"), paid_at=date(2026, 2, 1)),
                Transaction(user_id=owner.id, portfolio_id=same_ticker_elsewhere.id, ticker="ACME", side="BUY", quantity=Decimal("1"), price=Decimal("110"), traded_at=date(2026, 1, 2)),
                Dividend(user_id=owner.id, portfolio_id=same_ticker_elsewhere.id, ticker="ACME", amount=Decimal("3"), paid_at=date(2026, 2, 2)),
                Transaction(user_id=other_user.id, portfolio_id=other_users_portfolio.id, ticker="ACME", side="BUY", quantity=Decimal("1"), price=Decimal("120"), traded_at=date(2026, 1, 3)),
            ])
            db.commit()

            self.assertEqual(delete_position(target.id, "acme", owner, db), {"ok": True})
            self.assertEqual(
                db.scalar(select(func.count()).select_from(Transaction).where(Transaction.user_id == owner.id)),
                1,
            )
            self.assertEqual(
                db.scalar(select(func.count()).select_from(Dividend).where(Dividend.user_id == owner.id)),
                1,
            )
            self.assertIsNotNone(db.scalar(
                select(Asset).where(Asset.user_id == owner.id, Asset.ticker == "ACME")
            ))

            with self.assertRaises(HTTPException) as error:
                delete_position(other_users_portfolio.id, "ACME", owner, db)
            self.assertEqual(error.exception.status_code, 404)
            self.assertEqual(
                db.scalar(select(func.count()).select_from(Transaction).where(Transaction.user_id == other_user.id)),
                1,
            )
        engine.dispose()

    def test_fund_transfers_preserve_original_cost_and_expose_both_returns(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        first_day = date.today() - timedelta(days=4)
        second_day = first_day + timedelta(days=1)
        third_day = second_day + timedelta(days=1)
        fourth_day = third_day + timedelta(days=1)
        with Session(engine) as db:
            owner = User(email="owner@example.com", password_hash="unused")
            db.add(owner)
            db.commit()
            portfolio = Portfolio(user_id=owner.id, name="Fondos", strategy="Fondos de acumulación")
            db.add(portfolio)
            db.commit()
            create_transaction(
                TransactionInput(
                    portfolio_id=portfolio.id,
                    ticker="FONDOA",
                    side="BUY",
                    asset_type="fondo",
                    bank="MyInvestor",
                    quantity=Decimal("10"),
                    price=Decimal("10"),
                    traded_at=first_day,
                ),
                owner,
                db,
            )

            transfer = FundTransferInput(
                portfolio_id=portfolio.id,
                source_ticker="FONDOA",
                target_ticker="FONDOB",
                source_quantity=Decimal("4"),
                target_quantity=Decimal("2"),
                transfer_value=Decimal("60"),
                traded_at=second_day,
            )
            result = create_fund_transfer(transfer, owner, db)
            transfer_row = db.get(Transaction, result["id"])
            self.assertEqual(transfer_row.side, "MOVE")
            self.assertEqual(transfer_row.price, Decimal("15"))
            self.assertEqual(transfer_row.transfer_value, Decimal("60"))

            positions = calculate_positions(list_transactions_as_models(db, owner.id))
            self.assertEqual(positions[(portfolio.id, "FONDOA")]["quantity"], Decimal("6"))
            self.assertEqual(positions[(portfolio.id, "FONDOB")]["quantity"], Decimal("2"))
            self.assertEqual(positions[(portfolio.id, "FONDOB")]["average_cost"], Decimal("30"))
            self.assertEqual(positions[(portfolio.id, "FONDOB")]["original_average_cost"], Decimal("20"))

            payload = portfolio_payload(
                portfolio,
                positions,
                {"FONDOA": 10.0, "FONDOB": 35.0},
                {"FONDOA": "fondo", "FONDOB": "fondo"},
            )
            destination = next(item for item in payload["positions"] if item["ticker"] == "FONDOB")
            self.assertEqual(payload["invested_value"], 100.0)
            self.assertEqual(destination["change_percent"], (35 / 30 - 1) * 100)
            self.assertEqual(destination["cumulative_gain"], 30.0)
            self.assertAlmostEqual(destination["cumulative_gain_percent"], 75.0)
            self.assertTrue(destination["has_transfer_origin"])

            create_transaction(
                TransactionInput(
                    portfolio_id=portfolio.id,
                    ticker="FONDOB",
                    side="BUY",
                    asset_type="fondo",
                    bank="MyInvestor",
                    quantity=Decimal("1"),
                    price=Decimal("40"),
                    traded_at=third_day,
                ),
                owner,
                db,
            )
            create_fund_transfer(
                FundTransferInput(
                    portfolio_id=portfolio.id,
                    source_ticker="FONDOB",
                    target_ticker="FONDOC",
                    source_quantity=Decimal("1"),
                    target_quantity=Decimal("0.5"),
                    transfer_value=Decimal("50"),
                    traded_at=fourth_day,
                ),
                owner,
                db,
            )
            positions = calculate_positions(list_transactions_as_models(db, owner.id))
            self.assertEqual(positions[(portfolio.id, "FONDOB")]["quantity"], Decimal("2"))
            self.assertEqual(positions[(portfolio.id, "FONDOB")]["original_average_cost"], Decimal("80") / Decimal("3"))
            self.assertEqual(positions[(portfolio.id, "FONDOC")]["quantity"], Decimal("0.5"))
            self.assertLess(
                abs(
                    positions[(portfolio.id, "FONDOC")]["original_average_cost"]
                    - Decimal("160") / Decimal("3")
                ),
                Decimal("0.00000001"),
            )
            self.assertEqual(
                portfolio_payload(
                    portfolio,
                    positions,
                    {"FONDOA": 10.0, "FONDOB": 40.0, "FONDOC": 100.0},
                    {"FONDOA": "fondo", "FONDOB": "fondo", "FONDOC": "fondo"},
                )["invested_value"],
                140.0,
            )

            with patch(
                "app.services.history.resolve_market_history",
                side_effect=lambda ticker, period, start, end, session: (
                    ({first_day: 10.0, second_day: 10.0}, False)
                    if ticker == "FONDOA"
                    else ({second_day: 30.0}, False)
                ),
            ):
                history = history_series_data(
                    list_transactions_as_models(db, owner.id),
                    first_day,
                    second_day,
                    "custom",
                    db,
                )
            self.assertEqual(
                [point["value"] for point in history["series"][0]["invested_points"]],
                [100.0, 100.0],
            )
        engine.dispose()

    def test_fund_transfers_reject_insufficient_units_and_cannot_be_edited_or_orphaned(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            owner = User(email="owner@example.com", password_hash="unused")
            db.add(owner)
            db.commit()
            portfolio = Portfolio(user_id=owner.id, name="Fondos", strategy="Indexada")
            db.add(portfolio)
            db.commit()
            create_transaction(
                TransactionInput(
                    portfolio_id=portfolio.id,
                    ticker="FONDOA",
                    side="BUY",
                    asset_type="fondo",
                    bank="MyInvestor",
                    quantity=Decimal("2"),
                    price=Decimal("10"),
                    traded_at=date.today() - timedelta(days=2),
                ),
                owner,
                db,
            )
            invalid_transfer = FundTransferInput(
                portfolio_id=portfolio.id,
                source_ticker="FONDOA",
                target_ticker="FONDOB",
                source_quantity=Decimal("3"),
                target_quantity=Decimal("3"),
                transfer_value=Decimal("30"),
                traded_at=date.today() - timedelta(days=1),
            )
            with self.assertRaises(HTTPException) as insufficient_units:
                create_fund_transfer(invalid_transfer, owner, db)
            self.assertEqual(insufficient_units.exception.status_code, 422)

            valid_transfer = invalid_transfer.model_copy(update={
                "source_quantity": Decimal("1"),
                "target_quantity": Decimal("1"),
                "transfer_value": Decimal("10"),
            })
            transfer_id = create_fund_transfer(valid_transfer, owner, db)["id"]
            with self.assertRaises(HTTPException) as edit_error:
                update_transaction(
                    transfer_id,
                    TransactionInput(
                        portfolio_id=portfolio.id,
                        ticker="FONDOA",
                        side="BUY",
                        asset_type="fondo",
                        bank="MyInvestor",
                        quantity=Decimal("1"),
                        price=Decimal("10"),
                        traded_at=date.today(),
                    ),
                    owner,
                    db,
                )
            self.assertEqual(edit_error.exception.status_code, 422)
            with self.assertRaises(HTTPException) as position_error:
                delete_position(portfolio.id, "FONDOB", owner, db)
            self.assertEqual(position_error.exception.status_code, 409)

            self.assertEqual(remove_transaction(transfer_id, owner, db), {"ok": True})
            self.assertNotIn((portfolio.id, "FONDOB"), calculate_positions(list_transactions_as_models(db, owner.id)))
        engine.dispose()


if __name__ == "__main__":
    unittest.main()

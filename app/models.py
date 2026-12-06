from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, field_validator
from sqlalchemy import Date, DateTime, ForeignKey, Numeric, String, UniqueConstraint, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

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
    target_ticker: Mapped[str | None] = mapped_column(String(20), nullable=True)
    target_quantity: Mapped[Decimal | None] = mapped_column(Numeric(20, 8), nullable=True)
    transfer_value: Mapped[Decimal | None] = mapped_column(Numeric(20, 8), nullable=True)
    traded_at: Mapped[date] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class Dividend(Base):
    __tablename__ = "dividends"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    portfolio_id: Mapped[int] = mapped_column(ForeignKey("portfolios.id", ondelete="CASCADE"), index=True)
    ticker: Mapped[str] = mapped_column(String(20), index=True)
    bank: Mapped[str] = mapped_column(String(50), default="", server_default=text("''"))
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


class PasswordChangeInput(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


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
    bank: str = Field(min_length=1, max_length=50)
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

    @field_validator("bank")
    @classmethod
    def normalize_bank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Introduce el nombre del banco")
        return value


class FundTransferInput(BaseModel):
    portfolio_id: int
    source_ticker: str = Field(min_length=1, max_length=20)
    target_ticker: str = Field(min_length=1, max_length=20)
    source_quantity: Decimal = Field(gt=0, max_digits=20, decimal_places=8)
    target_quantity: Decimal = Field(gt=0, max_digits=20, decimal_places=8)
    transfer_value: Decimal = Field(gt=0, max_digits=20, decimal_places=8)
    traded_at: date

    @field_validator("source_ticker", "target_ticker")
    @classmethod
    def normalize_ticker(cls, value: str) -> str:
        value = value.strip().upper()
        if not value:
            raise ValueError("El ticker no puede estar vacío")
        return value


class DividendInput(BaseModel):
    portfolio_id: int
    ticker: str = Field(min_length=1, max_length=20)
    bank: str = Field(default="", max_length=50)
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

    @field_validator("bank")
    @classmethod
    def normalize_bank(cls, value: str) -> str:
        return value.strip()

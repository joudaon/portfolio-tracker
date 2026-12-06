from app.models import Portfolio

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
        original_average_cost = float(
            position.get("original_average_cost", position["average_cost"])
        )
        market_value = quantity * quote if quote is not None else None
        invested += quantity * original_average_cost
        if market_value is not None:
            total += market_value
            priced_invested += quantity * original_average_cost
        items.append({
            "ticker": ticker,
            "asset_type": asset_types.get(ticker, "accion"),
            "quantity": quantity,
            "average_cost": average_cost,
            "original_average_cost": original_average_cost,
            "has_transfer_origin": position.get("transferred_quantity", 0) > 0,
            "price": quote,
            "market_value": market_value,
            "cumulative_gain": (
                market_value - quantity * original_average_cost
                if market_value is not None else None
            ),
            "cumulative_gain_percent": (
                (market_value / (quantity * original_average_cost) - 1) * 100
                if market_value is not None and quantity * original_average_cost > 0
                else None
            ),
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

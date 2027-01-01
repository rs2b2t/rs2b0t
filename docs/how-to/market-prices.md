# Use recent trades in MarketMaker

In the OG desktop client, open **MarketMaker → Edit parameters**. **Dynamic pricing** is just below **Order book** and defaults to off. Check it to adjust quotes using recent trades, then start the script. The Book tab shows live quotes. The order book editor keeps your saved prices.

Run the helper once a minute on the same Mac, using the profile's exact name.

```sh
bun tools/market-prices.ts 'Seers Market'
```

Use `--preview` to inspect the learned baseline and current adjustments without writing anything. The helper reads the public [trade history](https://rs2b2t.com/market/trades) and [market overview](https://rs2b2t.com/market/overview). It uses the desktop's shared storage directory under `B0T_PROFILE_DIR` or the default macOS profile directory.

## How prices move

The **bid** is what Seers pays. The **ask** is what a customer pays. Saved prices seed the baseline. The helper learns from seven days of completed trades and uses the last 24 hours for temporary adjustments. It skips bundles, self-trades, missing identities, known local profiles and direct trades between Seers and another market.

### Lasting changes

The helper checks each item and trade direction separately. A move needs three different customers trading at least six hours apart across at least 24 hours. The newest trade must be less than a day old and support the move. For outside trades, each participant can count once, and the highest qualifying price must be within 25% of the lowest.

- A baseline moves toward the median, stopping at the newest confirming price. Each step is limited to 10% of the current baseline, with a minimum step size of 1 GP for cheap items. For example, repeated sales at 130 GP can move a 100 GP ask to 110 GP. Another independent set of sales can move it to 121 GP.
- Higher prices paid by our customers can lift both the ask and the bid. The bid uses the saved bid-to-ask ratio and must leave at least 10% below both the new ask and confirmed sale price. Cheaper supply can lower our bid. Lower sales can lower the ask while preserving a 5% markup over the previous bid and the week's average purchase cost.
- Outside buying can lift our ask. Cheaper sales elsewhere can lower our bid. Outside trades alone cannot raise our bid.

The helper saves the baseline and the last processed trade ID together in the profile's market feed. Once an item moves, its next step requires fresh trades. Repeated refreshes, restarts and quiet days leave the learned price intact. Editing the saved bid or ask resets that item's baseline on the next helper refresh. Switching books starts a new baseline. The order book editor always shows your manual prices.

### Our stock and customers

MarketMaker counts bank and backpack stock together. It estimates daily sales and purchases by averaging the past day's volume with the last six hours projected over a day. A recent unit carries five times the weight of an older unit. When one customer accounts for over 90% of a side's weighted volume, that side counts as one customer.

- **Low stock.** When sales exceed purchases and less than two days of stock remain, the ask can rise up to 10% with one buyer or 30% with several. The adjustment grows as inventory falls and net sales increase. Only several buyers can lift the bid, by up to 15%. A higher bid must stay at least 10% below both the baseline ask and recent average sale price.
- **Surplus.** When purchases exceed sales, more than three days of stock remain and daily purchases reach 5% of stock, the bid can fall up to 25%. With several suppliers or a full stock limit, the ask can fall up to 15%. The discount keeps at least a 5% markup over both the baseline bid and recent average cost. If the baseline ask is below that floor, it stays put. This uses recent averages and cannot guarantee profit on every lot.

### Other markets

Outside purchases can lift the ask. They never raise the bid. The higher of the stock-based ask and the outside adjustment wins.

- **Quick resale.** If a customer buys from Seers and then sells the same quantity of that item for more within ten minutes, the ask can rise by up to 10%. A match suggests a resale but cannot prove it. Repeats by the same account don't add steps.
- **Corroboration.** Two other markets buying from two distinct sellers at least ten minutes apart support a rise of up to 10%. Each additional pair supports another 10 percentage points, up to 60%. No account can count twice in either role. The helper uses the latest purchase per market and seller for each item. Prices in a group must be within 25% of the lowest, even if all are far above the saved price. The public feed cannot identify different accounts owned by the same person.
- **Price limit.** The increase stops at the lowest supporting purchase plus a 2% resale buffer, rounded to whole GP. With a baseline ask of 100 GP, two independent trades at 200 and 220 GP support 110 GP. A third at 210 GP supports 120 GP. A single unrelated sale at 1,000 GP has no effect on that group.
- **Cheap supply.** The lowest outside sale limits the bid to 98% of its price for 24 hours. A sale at 189 GP lowers a 210 GP bid to 185 GP. A later expensive sale cannot cancel that protection early. One unusually cheap sale can suppress buying until it expires.

MarketMaker checks for updates every five seconds between trades. If a queued sale changes price, the buyer must request a fresh quote. An open trade keeps its price. A running script keeps its last prices if the feed fails or is more than five minutes old. On restart, a stale feed restores matching baseline prices without temporary adjustments. If the feed is missing, MarketMaker uses the saved book and logs a warning.

To return to saved prices, stop MarketMaker, uncheck **Dynamic pricing** in **Edit parameters** and start it again. MarketMaker ignores learned prices and temporary adjustments while this is off. The scheduled helper exits without fetching data.

## Stock-gated ads and price checks

Advertisements show only sides the shop can trade: selling when stock is held, buying while below the stock cap. One-sided quotes use `18-na` or `na-22`. Customers can ask `pc iron ore` for the quote, current stock and stock cap.

The live check runs `ENGINE_DIR=/path/to/engine bun e2e/marketmaker-features-live.ts --base http://localhost:8888`.

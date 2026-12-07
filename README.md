# BTC Ledger

[![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/sabfatih/btc-ledger-01/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/sabfatih/btc-ledger-01/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trading bot for the [make.fun bounty "BTC Ledger: Trade 14 Assets, Keep the Most BTC"](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4). It starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on 15-minute candles, scored on final BTC times (1 − worst drawdown).

## Strategy

`main.ts` is a slow dual-EMA trend follower with a momentum confirmation and a hard stop-loss (full rules in [STRATEGY.md](STRATEGY.md)):

- **Enter** 33% of total holdings when the 24-candle (6h) EMA is above the 96-candle (24h) EMA by at least 0.2% and the last 24 candles are already up at least 0.5%.
- **Exit** 100% when the fast EMA falls back below the slow EMA, or when the close drops 1% below the entry close.
- **Wait** for 98 candles before the first trade: the slow EMA needs a full day to mean anything.
- **Deterministic**: every decision is a pure function of the candles seen so far. No clock, no randomness, no network.

## Practice results

Backtested on the kit's practice window (2026-12-01 → 2026-12-04, 288 steps), verified with `makefun grade-local`:

- This bot: score **1.0427** (final BTC 1.064, worst drawdown 2.0%, 5 trades).
- House momentum baseline: score **0.6209** (final BTC 0.788, worst drawdown 21.2%, 440 trades).
- Buy-and-hold 100% ETH for reference: score 1.0753 — but it holds the whole window through every dip, and on a reversed (falling) market it scores ~0.85, while this bot scores 0.9519 there.

## License

MIT. See [LICENSE](LICENSE).

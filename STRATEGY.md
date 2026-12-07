# Strategy: slow dual-EMA trend following with momentum confirmation

## The game

The bot starts with 1 BTC and trades ETH, SOL and RAY against BTC on
15-minute candles (288 steps over 3 days). Every trade fills at the next
candle's open and pays a 0.3% fee. The score is

    score = final BTC × (1 − worst drawdown)

so a trade pays twice when it goes wrong: once in the final BTC, once in
the drawdown multiplier. The whole strategy is built around that: trade
rarely, only on confirmed trends, and cut losers fast.

## The rules

Per asset, the bot tracks the close price, a fast EMA (24 candles = 6h)
and a slow EMA (96 candles = 24h), plus the 24-candle return.

**Enter — buy 33% of total holdings, only when all of these hold:**

1. At least 98 candles have been seen (the slow EMA needs a full day to
   mean anything; the first day of a 3-day window is where most false
   signals live).
2. Fast EMA above slow EMA by at least 0.2% — keeps out sideways chop,
   where the EMAs cross on noise.
3. The last 24 candles are up at least 0.5% — keeps out dead-cat bounces
   in a downtrend, where the EMAs can cross while the trend is still down.
4. The bot holds none of the asset.

33% per asset means at most ~99% invested when all three trend at once,
and each buy is big enough to matter after the 0.3% fee. No single asset
can sink the book.

**Exit — sell 100% when either holds:**

1. The close falls 1% below the entry price (stop-loss). The entry price
   is the open at which the buy filled, not the close the signal was
   decided on: a fill happens at the next candle's open, so measuring from
   the signal close would misstate the loss the position really carries
   whenever the open gaps from that close. A 1% fall from the price
   actually paid ends the trade before a slow trend can turn into a
   drawdown.
2. The fast EMA falls back below the slow EMA (trend over).

**Otherwise hold.** No other trades are ever made.

## Why this shape

- **Fees punish frequency.** A round trip costs 0.6% plus the
  close-to-open gap at the fill. The house momentum baseline buys on
  every up candle and sells on every down candle: 440 trades in the
  practice window, score 0.6209, final BTC 0.788, worst drawdown 21.2%.
  It churns itself to death. This bot makes 5 trades in the same window.
- **Drawdown is half the score.** Holding a volatile alt through a dip
  costs score even if the price later recovers, because the worst
  drawdown is measured against the running peak. The 1% stop-loss and the
  trend exit exist to keep the equity curve shallow.
- **The stop measures what was paid.** The entry price is the fill open,
  not the signal close (see the exit rule above). On the practice window
  the opens track the signal closes closely, so this changes no trade
  there — it is a correctness fix for the final window, where an
  open-to-close gap could otherwise make the stop fire on a loss the bot
  never carried, or miss a real 1% loss from the price actually paid.
  (2026-12-11 → 2026-12-14), so nothing is fitted to it. The parameters
  were chosen on the practice window (2026-12-01 → 2026-12-04) and then
  checked for robustness on three transformed copies of it: the price
  series inverted (a falling market), time-reversed (a market that ends
  where it started), and block-shuffled returns. The chosen parameters
  sit in a flat region — moving the momentum threshold, the EMA gap or
  the stop-loss by ±50% changes the score by less than 0.01 — so the
  result does not depend on a knife-edge fit.

## Backtest results

Local backtest on the kit's practice window (288 steps), exact ledger
mechanics (fills at next open, 0.3% fee, equity at each step's closes):

| Bot | Score | Final BTC | Worst drawdown | Trades |
| --- | --- | --- | --- | --- |
| This bot | 1.0427 | 1.064 | 2.0% | 5 |
| House momentum baseline | 0.6209 | 0.788 | 21.2% | 440 |
| Buy-and-hold 100% ETH (reference) | 1.0753 | 1.095 | 1.8% | 1 |
| Buy-and-hold 100% SOL (reference) | 1.0322 | 1.071 | 3.6% | 1 |
| Buy-and-hold 100% RAY (reference) | 1.0467 | 1.099 | 4.7% | 1 |

Robustness of this bot on transformed practice data:

| Scenario | Score |
| --- | --- |
| Practice window (as recorded) | 1.0427 |
| Prices inverted (falling market) | 0.9519 |
| Time-reversed | 0.9860 |
| Block-shuffled returns | 1.0248 |

Buy-and-hold wins the practice window outright — but only because that
window happened to be a steady alt uptrend (BTC/USD fell 11% while the
alts held up). On the inverted window it scores ~0.85. This bot gives up
~0.03 of practice score to buy ~0.10 of downside protection, which is
the right trade when the final window can go either way.

## Determinism and limits

Every decision is a pure function of the candles seen so far: no clock,
no randomness, no network, no files read. Prices are compared as floats
— the bot only compares ratios against thresholds and never accounts
exact integers, so double precision is far more than enough. One line in,
one line out, in lockstep; an unreadable line is answered with a hold.

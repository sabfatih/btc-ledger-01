// BTC Ledger bot: slow dual-EMA trend follower with a momentum confirmation
// and a hard stop-loss, trading ETH, SOL and RAY against BTC on 15-minute
// candles. One file, no imports, erasable TypeScript (Node 22 runs it as is).
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   In:  {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//        Prices are decimal integer strings in pBTC (10^-12 BTC) per whole
//        unit. One line per asset per 15-minute step, in the order ETH, SOL,
//        RAY. A line is answered before the next is sent.
//   Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//        N a whole number 20..100. Anything else counts as a hold.
// Read lines until end of input, then exit. Deterministic: every decision is
// a pure function of the candles seen so far; no clock, no randomness.
//
// Strategy (see STRATEGY.md for the reasoning and the backtest numbers):
//   - Per asset, track a fast EMA (24 candles = 6h) and a slow EMA (96
//     candles = 24h) of the close, plus the 24-candle return.
//   - BUY 33% of total holdings when the fast EMA is above the slow EMA by
//     at least 0.2% AND the last 24 candles gained at least 0.5%. 33% per
//     asset means at most ~99% invested when all three trend at once, and
//     each buy is big enough to matter after the 0.3% fee while no single
//     asset can sink the book.
//   - SELL 100% when the fast EMA falls back below the slow EMA (trend over)
//     or when the close drops 1% below the entry price — the open at which
//     the buy filled, not the close the signal was decided on (stop-loss).
//   - Nothing is traded before 98 candles: the slow EMA needs a full day to
//     mean anything, and the first day of a 3-day window is where most
//     false signals live. A bot that does nothing while unsure beats a bot
//     that churns: every fill costs 0.3%, and the score multiplies the final
//     BTC by (1 - worst drawdown), so a whipsawed entry pays twice.
//   - An order fills at the next candle's open, so "held" is only updated
//     when the asset's next line arrives exactly one step later; a later
//     line means the order was rejected (no candle) and nothing changed.
//     The bot never tracks the BTC balance itself: it only ever buys when it
//     holds none of the asset and sells when it holds some, so at most one
//     buy per asset is ever outstanding.

const STEP_MS = 15 * 60_000;
const FAST = 24;
const SLOW = 96;
const WARMUP = SLOW + 2;
const BUY_PCT = 33;
const SELL_PCT = 100;
const GAP = 0.002; // fast EMA must clear slow EMA by 0.2% to enter
const MOM_N = 24; // momentum lookback, candles
const MOM_MIN = 0.005; // 24-candle return must beat +0.5% to enter
const STOP_LOSS = 0.01; // sell if close falls 1% below the entry close
const HOLD = { action: 'hold' } as const;

/** One asset's view of the market and of its own position. */
interface AssetView {
  closes: number[]; // closes seen so far, in pBTC per whole unit (floats)
  fast: number; // fast EMA of the close, seeded with the first close
  slow: number; // slow EMA of the close, seeded with the first close
  held: boolean; // whether a buy of this asset has filled and not yet sold
  pending: { side: 'buy' | 'sell'; t: number } | null; // order decided on the last line
  entry: number; // price at which the current position was entered: the open at which the buy filled (0: none)
}

const views = new Map<string, AssetView>();

function viewFor(asset: string): AssetView {
  let v = views.get(asset);
  if (v === undefined) {
    v = { closes: [], fast: 0, slow: 0, held: false, pending: null, entry: 0 };
    views.set(asset, v);
  }
  return v;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8; an empty
 * line is a line, and a last line with no newline is yielded too. Each is
 * answered before the next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

/**
 * The decision for one candle line. A line that cannot be read (never sent
 * by the replay: not JSON, a price that is not a U64 decimal of at most 20
 * digits) is answered hold, so the bot stays in lockstep whatever comes.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const v = viewFor(asset);
  const tt = t as number;
  // The order decided on this asset's previous line filled at this candle's
  // open only when this is the very next step; otherwise it was rejected.
  // A buy that filled is measured from the price actually paid — this
  // candle's open — not from the close the signal was decided on, so the
  // stop-loss below tracks the loss the position really carries. The open
  // was already validated above as a U64 decimal string, so Number(open)
  // is a finite positive price here, the same float conversion used for
  // the close everywhere else.
  if (v.pending !== null && tt === v.pending.t + STEP_MS) {
    v.held = v.pending.side === 'buy';
    if (v.pending.side === 'buy') v.entry = Number(open);
  }
  v.pending = null;

  // Prices are compared as floats: the bot only ever compares ratios and
  // thresholds, never accounts exact integers, so double precision (ratios
  // up to ~1e14 pBTC, ~48 bits) is far more than enough.
  const k = Number(close);
  if (!(k > 0) || !Number.isFinite(k)) return HOLD;
  v.closes.push(k);
  const kf = 2 / (FAST + 1);
  const ks = 2 / (SLOW + 1);
  if (v.closes.length === 1) {
    v.fast = k;
    v.slow = k;
  } else {
    v.fast = k * kf + v.fast * (1 - kf);
    v.slow = k * ks + v.slow * (1 - ks);
  }
  if (v.closes.length < WARMUP) return HOLD;

  if (v.held) {
    // Stop-loss first: a 1% fall from the entry price (the open the buy
    // filled at) ends the trade before a slow trend can turn into a
    // drawdown. The score multiplies the final BTC by (1 - worst
    // drawdown), so cutting a loser early is worth more than riding it
    // back.
    if (v.entry > 0 && k < v.entry * (1 - STOP_LOSS)) {
      v.pending = { side: 'sell', t: tt };
      v.entry = 0;
      return { action: 'sell', pct: SELL_PCT };
    }
    // Trend over: the fast EMA has fallen back below the slow EMA.
    if (v.fast < v.slow * (1 - GAP)) {
      v.pending = { side: 'sell', t: tt };
      v.entry = 0;
      return { action: 'sell', pct: SELL_PCT };
    }
    return HOLD;
  }

  // Not held: enter only on a confirmed uptrend. The fast EMA must clear
  // the slow EMA by 0.2% (keeps out sideways chop) and the last 24 candles
  // must already be up at least 0.5% (keeps out dead-cat bounces in a
  // downtrend, where the EMAs can cross on noise alone).
  if (v.fast <= v.slow * (1 + GAP)) return HOLD;
  const n = v.closes.length;
  if (n <= MOM_N) return HOLD;
  if (k / v.closes[n - 1 - MOM_N] - 1 < MOM_MIN) return HOLD;
  v.pending = { side: 'buy', t: tt };
  v.entry = k;
  return { action: 'buy', pct: BUY_PCT };
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out
  // per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}

/**
 * 技术指标计算库 — 纯 TypeScript 实现
 * 与 bitget-skill-hub 的 Python 版本（pandas/numpy）算法一致
 * 在 bgtask daemon 中直接运行，无 Python 依赖
 */

/** EMA (Exponential Moving Average) */
export function calculateEMA(data: number[], period: number): number {
  if (data.length === 0) return 0;
  if (data.length < period) return data[data.length - 1];

  const multiplier = 2 / (period + 1);
  let ema = data.slice(0, period).reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < data.length; i++) {
    ema = (data[i] - ema) * multiplier + ema;
  }
  return ema;
}

/** ROC (Rate of Change) — 变化率 */
export function calculateROC(closes: number[], period: number = 20): number {
  if (closes.length < period + 1) return 0;
  const current = closes[closes.length - 1];
  const past = closes[closes.length - 1 - period];
  if (past === 0) return 0;
  return ((current - past) / past) * 100;
}

/** RSI (Relative Strength Index) — Wilder 平滑法 */
export function calculateRSI(closes: number[], period: number = 14): number {
  if (closes.length < period + 1) return 50;

  let gains = 0;
  let losses = 0;

  // 初始平均
  for (let i = 1; i <= period; i++) {
    const change = closes[i] - closes[i - 1];
    if (change > 0) gains += change;
    else losses += Math.abs(change);
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  // Wilder 平滑
  for (let i = period + 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (change > 0 ? change : 0)) / period;
    avgLoss =
      (avgLoss * (period - 1) + (change < 0 ? Math.abs(change) : 0)) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

/** MACD — 返回最新值 */
export interface MACDResult {
  macdLine: number;
  signalLine: number;
  histogram: number;
}

export function calculateMACD(
  closes: number[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9,
): MACDResult {
  if (closes.length < slowPeriod) {
    return { macdLine: 0, signalLine: 0, histogram: 0 };
  }

  // 计算完整 MACD 序列
  const macdSeries: number[] = [];
  for (let i = slowPeriod - 1; i < closes.length; i++) {
    const slice = closes.slice(0, i + 1);
    const fast = calculateEMA(slice, fastPeriod);
    const slow = calculateEMA(slice, slowPeriod);
    macdSeries.push(fast - slow);
  }

  const macdLine = macdSeries[macdSeries.length - 1];
  const signalLine = calculateEMA(macdSeries, signalPeriod);
  const histogram = macdLine - signalLine;

  return { macdLine, signalLine, histogram };
}

/** ATR (Average True Range) — Wilder 平滑 */
export function calculateATR(
  highs: number[],
  lows: number[],
  closes: number[],
  period: number = 14,
): number {
  if (highs.length < period + 1) return 0;

  const trs: number[] = [];
  for (let i = 1; i < highs.length; i++) {
    const tr = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1]),
    );
    trs.push(tr);
  }

  // Wilder 平滑
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return atr;
}

/**
 * 解析 Bitget K 线数据为数组
 * K 线格式: [[ts, open, high, low, close, volume, quoteVolume], ...]
 */
export interface KlineArrays {
  timestamps: number[];
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  volumes: number[];
}

export function parseKlines(rawKlines: (string | number)[][]): KlineArrays {
  const result: KlineArrays = {
    timestamps: [],
    opens: [],
    highs: [],
    lows: [],
    closes: [],
    volumes: [],
  };

  for (const k of rawKlines) {
    result.timestamps.push(Number(k[0]));
    result.opens.push(Number(k[1]));
    result.highs.push(Number(k[2]));
    result.lows.push(Number(k[3]));
    result.closes.push(Number(k[4]));
    result.volumes.push(Number(k[5]));
  }

  return result;
}

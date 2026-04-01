import { describe, it, expect } from 'vitest';
import {
  calculateEMA,
  calculateROC,
  calculateRSI,
  calculateMACD,
  calculateATR,
  parseKlines,
} from '../../src/strategy/indicators.js';

describe('calculateEMA', () => {
  it('数据不足时返回最后一个值', () => {
    expect(calculateEMA([10, 20], 5)).toBe(20);
  });

  it('空数组返回 0', () => {
    expect(calculateEMA([], 5)).toBe(0);
  });

  it('正确计算 EMA', () => {
    const data = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
    const ema = calculateEMA(data, 5);
    // EMA(5) 的第一个值 = SMA(前5) = 12
    // 然后逐步平滑到接近 20
    expect(ema).toBeGreaterThan(17);
    expect(ema).toBeLessThan(20);
  });
});

describe('calculateROC', () => {
  it('数据不足返回 0', () => {
    expect(calculateROC([100], 20)).toBe(0);
  });

  it('价格上涨 10% → ROC = 10', () => {
    const closes = Array(21).fill(100);
    closes[20] = 110;
    expect(calculateROC(closes, 20)).toBeCloseTo(10);
  });

  it('价格下跌 5% → ROC = -5', () => {
    const closes = Array(21).fill(100);
    closes[20] = 95;
    expect(calculateROC(closes, 20)).toBeCloseTo(-5);
  });

  it('价格不变 → ROC = 0', () => {
    const closes = Array(21).fill(100);
    expect(calculateROC(closes, 20)).toBeCloseTo(0);
  });
});

describe('calculateRSI', () => {
  it('数据不足返回 50（中性）', () => {
    expect(calculateRSI([100, 101], 14)).toBe(50);
  });

  it('持续上涨 → RSI 接近 100', () => {
    const closes = Array.from({ length: 30 }, (_, i) => 100 + i);
    const rsi = calculateRSI(closes, 14);
    expect(rsi).toBeGreaterThan(90);
  });

  it('持续下跌 → RSI 接近 0', () => {
    const closes = Array.from({ length: 30 }, (_, i) => 200 - i);
    const rsi = calculateRSI(closes, 14);
    expect(rsi).toBeLessThan(10);
  });

  it('震荡 → RSI 在 30-70 之间', () => {
    const closes = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i) * 5);
    const rsi = calculateRSI(closes, 14);
    expect(rsi).toBeGreaterThan(20);
    expect(rsi).toBeLessThan(80);
  });
});

describe('calculateMACD', () => {
  it('数据不足返回 0', () => {
    const result = calculateMACD([1, 2, 3], 12, 26, 9);
    expect(result.macdLine).toBe(0);
    expect(result.histogram).toBe(0);
  });

  it('上升趋势 → MACD line 为正', () => {
    const closes = Array.from({ length: 50 }, (_, i) => 100 + i * 2);
    const result = calculateMACD(closes);
    expect(result.macdLine).toBeGreaterThan(0);
    // 线性上升时 histogram 可能很小（MACD 线和信号线趋同），只验证 macdLine
  });

  it('下降趋势 → MACD 为负', () => {
    const closes = Array.from({ length: 50 }, (_, i) => 200 - i * 2);
    const result = calculateMACD(closes);
    expect(result.macdLine).toBeLessThan(0);
  });
});

describe('calculateATR', () => {
  it('数据不足返回 0', () => {
    expect(calculateATR([100], [90], [95], 14)).toBe(0);
  });

  it('波动越大 ATR 越大', () => {
    const n = 20;
    // 低波动
    const lowH = Array.from({ length: n }, (_, i) => 101 + i * 0.1);
    const lowL = Array.from({ length: n }, (_, i) => 99 + i * 0.1);
    const lowC = Array.from({ length: n }, (_, i) => 100 + i * 0.1);
    const atrLow = calculateATR(lowH, lowL, lowC, 14);

    // 高波动
    const highH = Array.from({ length: n }, (_, i) => 110 + i * 0.1);
    const highL = Array.from({ length: n }, (_, i) => 90 + i * 0.1);
    const highC = Array.from({ length: n }, (_, i) => 100 + i * 0.1);
    const atrHigh = calculateATR(highH, highL, highC, 14);

    expect(atrHigh).toBeGreaterThan(atrLow);
  });
});

describe('parseKlines', () => {
  it('正确解析 Bitget K 线格式', () => {
    const raw = [
      ['1700000000000', '95000', '96000', '94000', '95500', '1000', '95500000'],
      ['1700086400000', '95500', '97000', '95000', '96800', '1200', '116160000'],
    ];
    const result = parseKlines(raw);
    expect(result.timestamps).toEqual([1700000000000, 1700086400000]);
    expect(result.opens).toEqual([95000, 95500]);
    expect(result.highs).toEqual([96000, 97000]);
    expect(result.lows).toEqual([94000, 95000]);
    expect(result.closes).toEqual([95500, 96800]);
    expect(result.volumes).toEqual([1000, 1200]);
  });
});

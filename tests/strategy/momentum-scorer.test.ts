import { describe, it, expect } from 'vitest';
import { allocateByVolatility, type MomentumScore } from '../../src/strategy/momentum-scorer.js';

function makeScore(symbol: string, totalScore: number, atrPercent: number): MomentumScore {
  return {
    symbol,
    roc: 0,
    rsi: 50,
    macdHistogram: 0,
    atr: 0,
    atrPercent,
    rocScore: 0,
    rsiScore: 0,
    macdScore: 0,
    totalScore,
  };
}

describe('allocateByVolatility', () => {
  it('空数组返回空', () => {
    expect(allocateByVolatility([], 10000)).toEqual([]);
  });

  it('等波动率 → 等权分配', () => {
    const scores = [
      makeScore('BTCUSDT', 80, 3),
      makeScore('ETHUSDT', 70, 3),
      makeScore('SOLUSDT', 60, 3),
    ];
    const result = allocateByVolatility(scores, 9000);

    expect(result).toHaveLength(3);
    // 波动率相同，每个应该分到 3000
    for (const r of result) {
      expect(r.budget).toBeCloseTo(3000, 0);
      expect(r.weight).toBeCloseTo(1 / 3, 2);
    }
  });

  it('高波动币分配更少', () => {
    const scores = [
      makeScore('BTCUSDT', 80, 2),  // 低波动
      makeScore('SOLUSDT', 70, 6),  // 高波动
    ];
    const result = allocateByVolatility(scores, 10000);

    const btc = result.find((r) => r.symbol === 'BTCUSDT')!;
    const sol = result.find((r) => r.symbol === 'SOLUSDT')!;

    // BTC 波动低（ATR 2%），应分到更多
    expect(btc.budget).toBeGreaterThan(sol.budget);
    // 总和等于预算
    expect(btc.budget + sol.budget).toBeCloseTo(10000, 0);
  });

  it('权重归一化为 1', () => {
    const scores = [
      makeScore('BTCUSDT', 80, 2),
      makeScore('ETHUSDT', 70, 3),
      makeScore('SOLUSDT', 60, 5),
    ];
    const result = allocateByVolatility(scores, 10000);
    const totalWeight = result.reduce((s, r) => s + r.weight, 0);
    expect(totalWeight).toBeCloseTo(1, 5);
  });

  it('总预算正确分配', () => {
    const scores = [
      makeScore('BTCUSDT', 80, 2),
      makeScore('ETHUSDT', 70, 4),
      makeScore('SOLUSDT', 60, 8),
    ];
    const budget = 15000;
    const result = allocateByVolatility(scores, budget);
    const totalBudget = result.reduce((s, r) => s + r.budget, 0);
    expect(totalBudget).toBeCloseTo(budget, 0);
  });
});

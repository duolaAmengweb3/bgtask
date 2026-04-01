import { describe, it, expect } from 'vitest';
import { allocateBudget } from '../../src/strategy/budget-allocator.js';

describe('BudgetAllocator', () => {
  const traders = [
    { traderId: 'A', score: 80, allocatedBudget: 0 },
    { traderId: 'B', score: 60, allocatedBudget: 0 },
    { traderId: 'C', score: 40, allocatedBudget: 0 },
  ];

  it('equal 模式均分预算', () => {
    const result = allocateBudget([...traders], {
      budget: 300,
      maxPerTrader: 200,
      allocation: 'equal',
    });

    expect(result[0].allocatedBudget).toBe(100);
    expect(result[1].allocatedBudget).toBe(100);
    expect(result[2].allocatedBudget).toBe(100);
  });

  it('weighted 模式按评分分配', () => {
    const result = allocateBudget([...traders], {
      budget: 300,
      maxPerTrader: 200,
      allocation: 'weighted',
    });

    // 高分交易员获得更多预算
    expect(result[0].allocatedBudget!).toBeGreaterThan(result[2].allocatedBudget!);
  });

  it('不超过单交易员上限', () => {
    const result = allocateBudget([...traders], {
      budget: 1000,
      maxPerTrader: 100,
      allocation: 'equal',
    });

    for (const t of result) {
      expect(t.allocatedBudget!).toBeLessThanOrEqual(100);
    }
  });

  it('总分配不超过预算', () => {
    const result = allocateBudget([...traders], {
      budget: 200,
      maxPerTrader: 200,
      allocation: 'balanced',
    });

    const total = result.reduce((sum, t) => sum + (t.allocatedBudget ?? 0), 0);
    expect(total).toBeLessThanOrEqual(200);
  });
});

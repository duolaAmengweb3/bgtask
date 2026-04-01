import { describe, it, expect, vi } from 'vitest';
import { compareYields } from '../../src/strategy/yield-comparator.js';
import { OrderExecutor } from '../../src/executor/order-executor.js';
import type { BitgetProvider } from '../../src/provider/types.js';

function createMockProvider(earnAPY: number, fundingRate: number): BitgetProvider {
  return {
    name: 'mock',
    call: vi.fn().mockImplementation((_module: string, tool: string) => {
      if (tool === 'earn_get_products') {
        return Promise.resolve({
          success: true,
          data: [{ apy: String(earnAPY), productId: 'prod-1', periodType: 'flexible' }],
        });
      }
      if (tool === 'futures_get_funding_rate') {
        return Promise.resolve({
          success: true,
          data: { fundingRate: String(fundingRate) },
        });
      }
      return Promise.resolve({ success: false, data: null });
    }),
    check: vi.fn().mockResolvedValue({ available: true, detail: 'mock' }),
  };
}

describe('compareYields', () => {
  it('费率年化 > Earn + 阈值 → 推荐 delta-neutral', async () => {
    // 费率 0.01 (1%) → 年化 = 0.01 * 3 * 365 * 100 = 1095%
    // Earn APY = 7%
    // 差值 = 1088% > 5% 阈值
    const provider = createMockProvider(7, 0.01);
    const executor = new OrderExecutor(provider);
    const result = await compareYields(executor, 'BTCUSDT', 5);

    expect(result.bestPool).toBe('delta-neutral');
    expect(result.fundingAPY).toBeGreaterThan(result.earnAPY);
  });

  it('费率低于 Earn → 推荐 earn', async () => {
    // 费率 0.00001 → 年化 = 0.00001 * 3 * 365 * 100 = 1.095%
    // Earn APY = 7%
    const provider = createMockProvider(7, 0.00001);
    const executor = new OrderExecutor(provider);
    const result = await compareYields(executor, 'BTCUSDT', 5);

    expect(result.bestPool).toBe('earn');
  });

  it('费率为负且 Earn < 3% → 推荐 idle', async () => {
    const provider = createMockProvider(2, -0.001);
    const executor = new OrderExecutor(provider);
    const result = await compareYields(executor, 'BTCUSDT', 5);

    expect(result.bestPool).toBe('idle');
  });

  it('返回 Earn 产品 ID', async () => {
    const provider = createMockProvider(7, 0.001);
    const executor = new OrderExecutor(provider);
    const result = await compareYields(executor, 'BTCUSDT', 5);

    expect(result.earnProductId).toBe('prod-1');
  });
});

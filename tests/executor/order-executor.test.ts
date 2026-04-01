import { describe, it, expect, vi } from 'vitest';
import { OrderExecutor } from '../../src/executor/order-executor.js';
import type { BitgetProvider } from '../../src/provider/types.js';

function createMockProvider(): BitgetProvider {
  return {
    name: 'mock',
    call: vi.fn().mockResolvedValue({ success: true, data: { mock: true } }),
    check: vi.fn().mockResolvedValue({ available: true, detail: 'mock' }),
  };
}

describe('OrderExecutor', () => {
  it('getTicker 优先调 spot，失败降级 futures', async () => {
    const provider = createMockProvider();
    // mock spot 返回有 lastPr 的数据
    (provider.call as any).mockResolvedValueOnce({ success: true, data: { lastPr: '67000', symbol: 'BTCUSDT' } });
    const executor = new OrderExecutor(provider);
    const result = await executor.getTicker('BTCUSDT');
    expect(provider.call).toHaveBeenCalledWith('spot', 'spot_get_ticker', { symbol: 'BTCUSDT' });
    expect(result.success).toBe(true);
    expect((result.data as any).lastPr).toBe('67000');
  });

  it('getTicker spot 失败时降级到 futures', async () => {
    const provider = createMockProvider();
    // mock spot 失败
    (provider.call as any).mockResolvedValueOnce({ success: false, data: null, error: 'Failed' });
    // mock futures 成功
    (provider.call as any).mockResolvedValueOnce({ success: true, data: { lastPr: '67050', symbol: 'BTCUSDT' } });
    const executor = new OrderExecutor(provider);
    const result = await executor.getTicker('BTCUSDT');
    expect(provider.call).toHaveBeenCalledTimes(2);
    expect(result.success).toBe(true);
    expect((result.data as any).lastPr).toBe('67050');
  });

  it('getPositions 调用 futures 模块', async () => {
    const provider = createMockProvider();
    const executor = new OrderExecutor(provider);
    await executor.getPositions();
    expect(provider.call).toHaveBeenCalledWith('futures', 'futures_get_positions');
  });

  it('placeSpotOrder 传递正确参数', async () => {
    const provider = createMockProvider();
    const executor = new OrderExecutor(provider);
    await executor.placeSpotOrder({
      symbol: 'BTCUSDT',
      side: 'buy',
      orderType: 'market',
      size: '100',
    });
    expect(provider.call).toHaveBeenCalledWith('spot', 'spot_place_order', {
      symbol: 'BTCUSDT',
      side: 'buy',
      orderType: 'market',
      size: '100',
    });
  });

  it('getTraders 调用 copytrading 模块', async () => {
    const provider = createMockProvider();
    const executor = new OrderExecutor(provider);
    await executor.getTraders();
    expect(provider.call).toHaveBeenCalledWith('copytrading', 'copy_get_traders', undefined);
  });

  it('getAccountAssets 调用 account 模块', async () => {
    const provider = createMockProvider();
    const executor = new OrderExecutor(provider);
    await executor.getAccountAssets();
    expect(provider.call).toHaveBeenCalledWith('account', 'get_account_assets');
  });
});

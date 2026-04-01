import { describe, it, expect } from 'vitest';
import { BaseTemplate } from '../../src/templates/base-template.js';
import type { BitgetProvider } from '../../src/provider/types.js';

// Mock provider
const mockProvider: BitgetProvider = {
  name: 'mock',
  async call() { return { success: true, data: {} }; },
  async check() { return { available: true, detail: 'mock' }; },
};

class TestTemplate extends BaseTemplate<{ symbol: string; dryRun?: boolean; duration?: number }> {
  ran = false;
  protected async run() {
    this.ran = true;
  }
}

describe('BaseTemplate', () => {
  it('execute 调用 run 方法', async () => {
    const tpl = new TestTemplate({ symbol: 'BTCUSDT' }, mockProvider);
    await tpl.execute();
    expect(tpl.ran).toBe(true);
  });

  it('isExpired 在时间到后返回 true', async () => {
    const tpl = new TestTemplate({ symbol: 'BTCUSDT', duration: 0.001 }, mockProvider);
    // Access protected method through a trick
    await tpl.execute();
    // 等一下让时间过期
    await new Promise(r => setTimeout(r, 10));
    expect((tpl as any).isExpired()).toBe(true);
  });

  it('getElapsedSeconds 返回正数', async () => {
    const tpl = new TestTemplate({ symbol: 'BTCUSDT' }, mockProvider);
    await tpl.execute();
    expect((tpl as any).getElapsedSeconds()).toBeGreaterThanOrEqual(0);
  });
});

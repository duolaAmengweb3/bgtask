import { describe, it, expect, vi } from 'vitest';
import { runSafetyChecks } from '../../src/security/safety-gate.js';
import { RISK_PROFILES } from '../../src/strategy/risk-profile.js';
import type { BitgetProvider } from '../../src/provider/types.js';

function mockProvider(totalAssets = 10000): BitgetProvider {
  return {
    name: 'mock',
    call: vi.fn().mockImplementation(async (_mod, tool) => {
      if (tool === 'get_account_assets') {
        return { success: true, data: { data: [{ usdtEquity: String(totalAssets) }] } };
      }
      if (tool === 'futures_get_positions') {
        return { success: true, data: { data: [] } };
      }
      return { success: true, data: {} };
    }),
    check: vi.fn().mockResolvedValue({ available: true, detail: 'mock' }),
  };
}

describe('SafetyGate', () => {
  const risk = RISK_PROFILES.conservative;

  it('DANGER 工具直接拒绝', async () => {
    const result = await runSafetyChecks({
      provider: mockProvider(),
      toolName: 'withdraw',
      amount: 100,
      riskProfile: risk,
      symbol: 'BTCUSDT',
      side: 'buy',
      dryRun: false,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('DANGER');
  });

  it('dry-run 模式不允许执行', async () => {
    const result = await runSafetyChecks({
      provider: mockProvider(),
      toolName: 'spot_place_order',
      amount: 100,
      riskProfile: risk,
      symbol: 'BTCUSDT',
      side: 'buy',
      dryRun: true,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('dry-run');
  });

  it('金额超过仓位比例上限时拒绝', async () => {
    // 总资产 1000，conservative maxPositionPercent=5%，金额 100 = 10% > 5%
    const result = await runSafetyChecks({
      provider: mockProvider(1000),
      toolName: 'spot_place_order',
      amount: 100,
      riskProfile: risk,
      symbol: 'BTCUSDT',
      side: 'buy',
      dryRun: false,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('超过');
  });

  it('金额在限额内允许执行', async () => {
    // 总资产 10000，conservative maxPositionPercent=5%，金额 100 = 1% < 5%
    const result = await runSafetyChecks({
      provider: mockProvider(10000),
      toolName: 'spot_place_order',
      amount: 100,
      riskProfile: risk,
      symbol: 'BTCUSDT',
      side: 'buy',
      dryRun: false,
    });
    expect(result.allowed).toBe(true);
  });

  it('READ 级别工具直接通过', async () => {
    const result = await runSafetyChecks({
      provider: mockProvider(),
      toolName: 'spot_get_ticker',
      amount: 0,
      riskProfile: risk,
      symbol: 'BTCUSDT',
      side: 'buy',
      dryRun: false,
    });
    expect(result.allowed).toBe(true);
  });
});

import type { BitgetProvider } from '../provider/types.js';

export interface RiskProfile {
  name: string;
  maxPositionPercent: number;
  maxLeverage: number;
  stopLossPercent: number;
  takeProfitPercent: number;
  requirePositionCheck: boolean;
  maxDailyTrades: number;
  confirmThresholdUsdt: number;
}

/**
 * 总资产计算口径：
 * - 取值来源：account.get_account_assets 返回的 USDT 计价总资产
 * - 包含：现货 + 合约保证金 + 理财（按可用余额计）
 * - 不包含：锁仓中的资产、未结算收益
 * - 币种折算：统一以 USDT 计价（API 返回值自带折算）
 * - 现货与合约共用风控口径（取合并总资产）
 */
export const RISK_PROFILES: Record<string, RiskProfile> = {
  conservative: {
    name: '稳健档',
    maxPositionPercent: 5,
    maxLeverage: 3,
    stopLossPercent: 2,
    takeProfitPercent: 5,
    requirePositionCheck: true,
    maxDailyTrades: 3,
    confirmThresholdUsdt: 200,
  },
  balanced: {
    name: '平衡档',
    maxPositionPercent: 10,
    maxLeverage: 10,
    stopLossPercent: 5,
    takeProfitPercent: 10,
    requirePositionCheck: true,
    maxDailyTrades: 10,
    confirmThresholdUsdt: 500,
  },
  aggressive: {
    name: '激进档',
    maxPositionPercent: 20,
    maxLeverage: 20,
    stopLossPercent: 10,
    takeProfitPercent: 20,
    requirePositionCheck: false,
    maxDailyTrades: 50,
    confirmThresholdUsdt: 1000,
  },
};

/** 按名称获取风险档位 */
export function getRiskProfile(name: string): RiskProfile {
  return RISK_PROFILES[name] || RISK_PROFILES.conservative;
}

/** 获取总资产（USDT 计价） */
export async function getTotalAssets(provider: BitgetProvider): Promise<number> {
  const result = await provider.call('account', 'get_account_assets');
  if (!result.success) return 0;

  const assets = (result.data as any)?.data ?? [];
  return assets.reduce((sum: number, a: any) => {
    return sum + parseFloat(a.usdtEquity || a.available || '0');
  }, 0);
}

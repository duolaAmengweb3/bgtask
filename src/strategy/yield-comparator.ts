/**
 * 收益率比较器
 * 比较 Earn APY 和 Funding Rate 年化收益
 */

import { OrderExecutor } from '../executor/order-executor.js';
import { logger } from '../utils/logger.js';

export interface YieldComparison {
  earnAPY: number; // Earn 活期 APY (%)
  fundingAPY: number; // 资金费率年化 (%)
  bestPool: 'earn' | 'delta-neutral' | 'idle';
  diff: number; // fundingAPY - earnAPY
  earnProductId?: string; // Earn 产品 ID（用于申购）
}

/**
 * 获取 Earn 活期 APY
 */
export async function getEarnAPY(
  executor: OrderExecutor,
  coin = 'USDT',
): Promise<{ apy: number; productId?: string }> {
  try {
    const result = await executor.getEarnProducts(coin);
    if (!result.success || !result.data) {
      return { apy: 0 };
    }

    const products = result.data as any[];
    if (!Array.isArray(products) || products.length === 0) {
      return { apy: 0 };
    }

    // 找活期产品
    const flexible = products.find(
      (p) =>
        p.periodType === 'flexible' ||
        p.period === '0' ||
        p.productType === 'flexible',
    );
    const product = flexible || products[0];
    const apy = parseFloat(product.apy || product.annualInterestRate || '0');

    return { apy, productId: product.productId };
  } catch (err) {
    logger.warn(`[YieldComparator] Earn APY 获取失败: ${err}`);
    return { apy: 0 };
  }
}

/**
 * 获取费率年化收益
 */
export async function getFundingAPY(
  executor: OrderExecutor,
  symbol: string,
): Promise<number> {
  try {
    const result = await executor.getFundingRate(symbol, false);
    if (!result.success || !result.data) return 0;

    // CoreProvider 已在内部穿透 bitget-core 的包装层
    // data 格式: { currentFundRate: [{ fundingRate: "0.000041" }] } 或 { fundingRate: "..." }
    const data = result.data as any;

    let rate = 0;
    if (data?.currentFundRate && Array.isArray(data.currentFundRate)) {
      const found = data.currentFundRate.find((r: any) => r.symbol === symbol) || data.currentFundRate[0];
      rate = parseFloat(found?.fundingRate || '0');
    } else if (data?.fundingRate !== undefined) {
      rate = parseFloat(data.fundingRate);
    }

    // 年化 = 费率 × 3次/天 × 365天 × 100 (转为百分比)
    return rate * 3 * 365 * 100;
  } catch (err) {
    logger.warn(`[YieldComparator] Funding APY 获取失败: ${err}`);
    return 0;
  }
}

/**
 * 比较两个收益池
 */
export async function compareYields(
  executor: OrderExecutor,
  symbol: string,
  switchThreshold: number,
): Promise<YieldComparison> {
  const [earn, fundingAPY] = await Promise.all([
    getEarnAPY(executor),
    getFundingAPY(executor, symbol),
  ]);

  const diff = fundingAPY - earn.apy;
  let bestPool: YieldComparison['bestPool'];

  if (fundingAPY < 0 && earn.apy < 3) {
    bestPool = 'idle';
  } else if (diff > switchThreshold) {
    bestPool = 'delta-neutral';
  } else {
    bestPool = 'earn';
  }

  return {
    earnAPY: earn.apy,
    fundingAPY,
    bestPool,
    diff,
    earnProductId: earn.productId,
  };
}

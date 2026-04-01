/**
 * 资金费率扫描器
 * 扫描指定交易对的费率，筛出满足条件的标的
 */

import { OrderExecutor } from '../executor/order-executor.js';
import { logger } from '../utils/logger.js';

export interface FundingCandidate {
  symbol: string;
  currentRate: number; // 当前费率（%）
  rates: number[]; // 最近 N 期费率
  annualized: number; // 年化收益率（%）
}

/**
 * 扫描交易对费率，返回满足条件的候选标的
 */
export async function scanFundingRates(
  executor: OrderExecutor,
  symbols: string[],
  minRate: number,
  minConsecutive: number,
): Promise<FundingCandidate[]> {
  const candidates: FundingCandidate[] = [];

  for (const symbol of symbols) {
    try {
      // 获取历史费率
      const histResult = await executor.getFundingRate(symbol, true);
      if (!histResult.success || !histResult.data) continue;

      // CoreProvider 已穿透包装，histData 直接是数组或对象
      const histData = histResult.data as any;
      const rateList = Array.isArray(histData) ? histData : histData?.list || [];
      if (rateList.length < minConsecutive) continue;

      // 提取最近 N 期费率（fundingRate 是小数如 0.00007，乘 100 变成百分比）
      const recentRates = rateList
        .slice(0, minConsecutive)
        .map((r: any) => parseFloat(r.fundingRate || r.rate || '0') * 100);

      // 检查是否全部 > minRate
      const allPositive = recentRates.every((r: number) => r >= minRate);
      if (!allPositive) continue;

      // 获取当前费率
      const currentResult = await executor.getFundingRate(symbol, false);
      if (!currentResult.success) continue;

      const currentData = currentResult.data as any;

      let currentRateRaw = 0;
      if (currentData?.currentFundRate && Array.isArray(currentData.currentFundRate)) {
        const found = currentData.currentFundRate.find((r: any) => r.symbol === symbol) || currentData.currentFundRate[0];
        currentRateRaw = parseFloat(found?.fundingRate || '0');
      } else if (currentData?.fundingRate !== undefined) {
        currentRateRaw = parseFloat(currentData.fundingRate);
      }

      const currentRate = currentRateRaw * 100; // 转为百分比
      const annualized = currentRate * 3 * 365; // 每天3次 × 365天

      candidates.push({
        symbol,
        currentRate,
        rates: recentRates,
        annualized,
      });

      logger.info(
        `[FundingScanner] ${symbol}: 当前费率 ${currentRate.toFixed(4)}%, 年化 ${annualized.toFixed(1)}%`,
      );
    } catch (err) {
      logger.warn(`[FundingScanner] ${symbol} 扫描失败: ${err}`);
    }
  }

  // 按年化收益排序
  return candidates.sort((a, b) => b.annualized - a.annualized);
}

/**
 * 检查交易对流动性（买卖价差）
 */
export async function checkLiquidity(
  executor: OrderExecutor,
  symbol: string,
  maxSpreadPercent: number,
): Promise<{ ok: boolean; spread: number }> {
  const depthResult = await executor.getDepth(symbol, 5);
  if (!depthResult.success || !depthResult.data) {
    return { ok: false, spread: Infinity };
  }

  const data = depthResult.data as any;
  const asks = data.asks || [];
  const bids = data.bids || [];

  if (asks.length === 0 || bids.length === 0) {
    return { ok: false, spread: Infinity };
  }

  const bestAsk = parseFloat(asks[0][0]);
  const bestBid = parseFloat(bids[0][0]);
  const spread = ((bestAsk - bestBid) / bestBid) * 100;

  return { ok: spread <= maxSpreadPercent, spread };
}

/**
 * 动量评分模型
 * 三因子评分：ROC(40%) + RSI(30%) + MACD柱(30%)
 * 附带 ATR 用于波动率缩放
 */

import { OrderExecutor } from '../executor/order-executor.js';
import {
  calculateROC,
  calculateRSI,
  calculateMACD,
  calculateATR,
  parseKlines,
} from './indicators.js';
import { logger } from '../utils/logger.js';

export interface MomentumScore {
  symbol: string;
  roc: number;
  rsi: number;
  macdHistogram: number;
  atr: number;
  atrPercent: number; // ATR / 价格 * 100
  rocScore: number;
  rsiScore: number;
  macdScore: number;
  totalScore: number; // 0-100
}

/** ROC 评分：正值越大分越高 */
function scoreROC(roc: number): number {
  if (roc <= -20) return 0;
  if (roc >= 30) return 100;
  // 线性映射 [-20, 30] → [0, 100]
  return ((roc + 20) / 50) * 100;
}

/** RSI 评分：50-65 最高，极端值扣分 */
function scoreRSI(rsi: number): number {
  if (rsi < 30) return 20;
  if (rsi < 50) return 20 + ((rsi - 30) / 20) * 40; // 30→50 映射到 20→60
  if (rsi < 65) return 60 + ((rsi - 50) / 15) * 40; // 50→65 映射到 60→100
  if (rsi < 80) return 100 - ((rsi - 65) / 15) * 40; // 65→80 映射到 100→60
  return 30; // >80 过热
}

/** MACD 柱状图评分：正且越大分越高 */
function scoreMACDHistogram(hist: number, price: number): number {
  // 归一化到价格的百分比
  const normalized = (hist / price) * 100;
  if (normalized <= -0.5) return 0;
  if (normalized >= 0.5) return 100;
  return ((normalized + 0.5) / 1.0) * 100;
}

/**
 * 对单个币种评分
 */
export async function scoreMomentum(
  executor: OrderExecutor,
  symbol: string,
): Promise<MomentumScore | null> {
  try {
    // 获取 50 天日 K 线（保证指标计算有足够数据）
    const candleResult = await executor.getCandles(symbol, '1day', 50);
    if (!candleResult.success || !candleResult.data) {
      logger.warn(`[MomentumScorer] ${symbol}: K线获取失败`);
      return null;
    }

    const rawKlines = candleResult.data as (string | number)[][];
    if (rawKlines.length < 30) {
      logger.warn(`[MomentumScorer] ${symbol}: K线数据不足 (${rawKlines.length})`);
      return null;
    }

    const klines = parseKlines(rawKlines);
    const currentPrice = klines.closes[klines.closes.length - 1];

    // 计算指标
    const roc = calculateROC(klines.closes, 20);
    const rsi = calculateRSI(klines.closes, 14);
    const macd = calculateMACD(klines.closes);
    const atr = calculateATR(klines.highs, klines.lows, klines.closes, 14);
    const atrPercent = (atr / currentPrice) * 100;

    // 评分
    const rocScoreVal = scoreROC(roc);
    const rsiScoreVal = scoreRSI(rsi);
    const macdScoreVal = scoreMACDHistogram(macd.histogram, currentPrice);

    const totalScore = rocScoreVal * 0.4 + rsiScoreVal * 0.3 + macdScoreVal * 0.3;

    return {
      symbol,
      roc,
      rsi,
      macdHistogram: macd.histogram,
      atr,
      atrPercent,
      rocScore: rocScoreVal,
      rsiScore: rsiScoreVal,
      macdScore: macdScoreVal,
      totalScore,
    };
  } catch (err) {
    logger.warn(`[MomentumScorer] ${symbol}: 评分失败 — ${err}`);
    return null;
  }
}

/**
 * 全币池评分并排序
 */
export async function scoreAll(
  executor: OrderExecutor,
  symbols: string[],
  cooldownList?: Map<string, number>,
): Promise<MomentumScore[]> {
  const scores: MomentumScore[] = [];

  for (const symbol of symbols) {
    // 检查冷却期
    if (cooldownList?.has(symbol)) {
      const cooldownEnd = cooldownList.get(symbol)!;
      if (Date.now() < cooldownEnd) {
        logger.info(`[MomentumScorer] ${symbol} 在冷却期中，跳过`);
        continue;
      }
      cooldownList.delete(symbol);
    }

    const score = await scoreMomentum(executor, symbol);
    if (score) scores.push(score);
  }

  return scores.sort((a, b) => b.totalScore - a.totalScore);
}

/**
 * 波动率缩放仓位分配
 * 波动大的币少配，波动小的币多配
 */
export function allocateByVolatility(
  scores: MomentumScore[],
  totalBudget: number,
): { symbol: string; budget: number; weight: number }[] {
  if (scores.length === 0) return [];

  const avgATR = scores.reduce((s, t) => s + t.atrPercent, 0) / scores.length;

  const rawWeights = scores.map((s) => ({
    symbol: s.symbol,
    weight: avgATR / (s.atrPercent || avgATR), // 波动小的权重大
  }));

  const totalWeight = rawWeights.reduce((s, w) => s + w.weight, 0);

  return rawWeights.map((w) => ({
    symbol: w.symbol,
    weight: w.weight / totalWeight,
    budget: (w.weight / totalWeight) * totalBudget,
  }));
}

/**
 * AlphaRotator — 强势雷达
 * 动量轮动策略：月度评分 + 波动率缩放 + 恐惧避险
 */

import type { BitgetProvider } from '../provider/types.js';
import { OrderExecutor } from '../executor/order-executor.js';
import { scoreAll, allocateByVolatility } from '../strategy/momentum-scorer.js';
import { getFearGreedIndex } from '../external/fear-greed.js';
import { createNotifier } from '../notify/notifier.js';
import { runSafetyChecks, incrementDailyTrades } from '../security/safety-gate.js';
import { getRiskProfile } from '../strategy/risk-profile.js';
import { logger } from '../utils/logger.js';

export interface AlphaRotatorConfig {
  symbols: string[];
  topN: number;
  budget: number;
  rebalanceDays: number;
  singleStopLoss: number;
  fearThreshold: number;
  fearRecovery: number;
  cooldownDays: number;
  idleToEarn: boolean;
  riskProfile: string;
  dryRun: boolean;
  skipConfirm?: boolean;
}

const DEFAULTS: AlphaRotatorConfig = {
  symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'AVAXUSDT'],
  topN: 3,
  budget: 3000,
  rebalanceDays: 30,
  singleStopLoss: 15,
  fearThreshold: 20,
  fearRecovery: 30,
  cooldownDays: 60,
  idleToEarn: true,
  riskProfile: 'balanced',
  dryRun: false,
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runAlphaRotator(
  userConfig: Partial<AlphaRotatorConfig>,
  provider: BitgetProvider,
): Promise<void> {
  const config = { ...DEFAULTS, ...userConfig };
  const executor = new OrderExecutor(provider);
  const notifier = createNotifier();
  const profile = getRiskProfile(config.riskProfile);

  logger.info(
    `[AlphaRotator] 启动 — 预算 ${config.budget}U, 币池 ${config.symbols.join(',')}, Top ${config.topN}`,
  );

  const cooldownList = new Map<string, number>(); // symbol → 冷却结束时间
  const holdings = new Map<string, { size: number; entryPrice: number }>(); // 当前持仓
  let isInShelter = false;

  // 主循环
  while (true) {
    // ===== 1. 检查恐惧指数 =====
    const fgi = await getFearGreedIndex();

    if (!isInShelter && fgi.value < config.fearThreshold) {
      logger.info(`[AlphaRotator] 恐惧指数 ${fgi.value} < ${config.fearThreshold}，触发避险`);

      // 清仓所有持仓
      for (const [symbol, holding] of holdings) {
        if (holding.size > 0) {
          await executor.placeSpotOrderFull({
            symbol,
            side: 'sell',
            orderType: 'market',
            size: holding.size.toFixed(6),
          });
        }
      }
      holdings.clear();

      if (config.idleToEarn) {
        await parkBudgetToEarn(executor, config.budget);
      }

      isInShelter = true;
      await notifier.send('alpha-rotator', 'fear_exit', {
        恐惧指数: fgi.value,
        分类: fgi.classification,
        动作: '所有持仓已清空，资金转入 Earn',
      });
    }

    if (isInShelter) {
      if (fgi.value >= config.fearRecovery) {
        logger.info(`[AlphaRotator] 恐惧指数恢复至 ${fgi.value}，退出避险`);

        if (config.idleToEarn) {
          await redeemBudgetFromEarn(executor);
        }

        isInShelter = false;
        await notifier.send('alpha-rotator', 'fear_recovery', { 恐惧指数: fgi.value });
        // 继续执行评分逻辑
      } else {
        await sleep(4 * 3600 * 1000); // 避险期间每 4h 检查
        continue;
      }
    }

    // ===== 2. 全币池评分 =====
    const scores = await scoreAll(executor, config.symbols, cooldownList);
    if (scores.length === 0) {
      logger.warn(`[AlphaRotator] 无可评分的币种`);
      await sleep(3600 * 1000);
      continue;
    }

    const topScores = scores.slice(0, config.topN);
    logger.info(
      `[AlphaRotator] Top ${config.topN}: ${topScores.map((s) => `${s.symbol}(${s.totalScore.toFixed(0)})`).join(', ')}`,
    );

    // ===== 3. 波动率缩放分配 =====
    const allocations = allocateByVolatility(topScores, config.budget);

    // ===== 4. 执行调仓 =====
    // 4.1 卖出不在 Top N 的持仓
    for (const [symbol, holding] of holdings) {
      if (!topScores.find((s) => s.symbol === symbol)) {
        const safetyResult = await runSafetyChecks({
          provider, toolName: 'spot_place_order', amount: holding.size * holding.entryPrice,
          riskProfile: profile, symbol, side: 'sell', dryRun: config.dryRun, skipConfirm: config.skipConfirm,
        });
        if (safetyResult.allowed) {
          await executor.placeSpotOrderFull({
            symbol, side: 'sell', orderType: 'market', size: holding.size.toFixed(6),
          });
          incrementDailyTrades();
        }
        holdings.delete(symbol);
        logger.info(`[AlphaRotator] 卖出 ${symbol} (跌出 Top ${config.topN})`);
      }
    }

    // 4.2 买入/调整 Top N
    for (const alloc of allocations) {
      const ticker = await executor.getTicker(alloc.symbol);
      if (!ticker.success) continue;
      const currentPrice = parseFloat((ticker.data as any).lastPr || (ticker.data as any).last);
      const targetSize = alloc.budget / currentPrice;
      const currentSize = holdings.get(alloc.symbol)?.size || 0;
      const diff = targetSize - currentSize;

      // 偏差超 10% 才调
      if (Math.abs(diff) / (targetSize || 1) > 0.1) {
        const side = diff > 0 ? 'buy' : 'sell';
        const absSize = Math.abs(diff);
        const amount = absSize * currentPrice;

        const safetyResult = await runSafetyChecks({
          provider, toolName: 'spot_place_order', amount,
          riskProfile: profile, symbol: alloc.symbol, side: side as 'buy' | 'sell',
          dryRun: config.dryRun, skipConfirm: config.skipConfirm,
        });

        if (safetyResult.allowed) {
          await executor.placeSpotOrderFull({
            symbol: alloc.symbol, side, orderType: 'market', size: absSize.toFixed(6),
          });
          incrementDailyTrades();
          holdings.set(alloc.symbol, { size: targetSize, entryPrice: currentPrice });
          logger.info(
            `[AlphaRotator] ${side} ${alloc.symbol}: ${absSize.toFixed(6)} @ ${currentPrice}`,
          );
        }
      } else if (!holdings.has(alloc.symbol)) {
        holdings.set(alloc.symbol, { size: currentSize, entryPrice: currentPrice });
      }
    }

    await notifier.send('alpha-rotator', 'rebalance', {
      持仓: topScores.map((s) => s.symbol).join(', '),
      恐惧指数: fgi.value,
      下次再平衡: `${config.rebalanceDays} 天后`,
    });

    // ===== 5. 等待到下次再平衡，期间持续检查止损和恐惧 =====
    const rebalanceAt = Date.now() + config.rebalanceDays * 86400000;

    while (Date.now() < rebalanceAt) {
      await sleep(3600 * 1000); // 每小时检查

      // 5.1 恐惧指数检查
      const midFgi = await getFearGreedIndex();
      if (midFgi.value < config.fearThreshold) {
        break; // 跳出内循环，回到外循环触发避险
      }

      // 5.2 单币止损检查
      for (const [symbol, holding] of holdings) {
        const ticker = await executor.getTicker(symbol);
        if (!ticker.success) continue;

        const currentPrice = parseFloat((ticker.data as any).lastPr || (ticker.data as any).last);
        const loss = ((currentPrice - holding.entryPrice) / holding.entryPrice) * 100;

        if (loss < -config.singleStopLoss) {
          await executor.placeSpotOrderFull({
            symbol, side: 'sell', orderType: 'market', size: holding.size.toFixed(6),
          });
          holdings.delete(symbol);
          cooldownList.set(symbol, Date.now() + config.cooldownDays * 86400000);

          await notifier.send('alpha-rotator', 'stop_loss', {
            标的: symbol,
            亏损: `${loss.toFixed(2)}%`,
            冷却期: `${config.cooldownDays} 天`,
          });
          logger.info(`[AlphaRotator] 止损 ${symbol}: ${loss.toFixed(2)}%`);
        }
      }

      // 5.3 IPC 上报状态
      process.send?.({
        type: 'stat',
        data: {
          template: 'alpha-rotator',
          holdings: Array.from(holdings.entries()).map(([s, h]) => ({ symbol: s, size: h.size })),
          fearIndex: midFgi.value,
          status: isInShelter ? 'shelter' : 'running',
        },
      });
    }
  }
}

async function parkBudgetToEarn(executor: OrderExecutor, _amount: number): Promise<void> {
  try {
    const assets = await executor.getAccountAssets('spot', 'USDT');
    if (!assets.success) return;
    const available = parseFloat(((assets.data as any[])?.[0]?.available) || '0');
    if (available < 10) return;

    await executor.transfer('spot', 'funding', 'USDT', available.toFixed(2));
    const products = await executor.getEarnProducts('USDT');
    if (!products.success || !products.data) return;
    const productList = products.data as any[];
    if (productList.length > 0) {
      await executor.earnSubscribe(productList[0].productId, available.toFixed(2));
    }
  } catch (err) {
    logger.warn(`[AlphaRotator] Earn 停泊失败: ${err}`);
  }
}

async function redeemBudgetFromEarn(executor: OrderExecutor): Promise<void> {
  try {
    const holdings = await executor.getEarnHoldings('USDT');
    if (!holdings.success || !holdings.data) return;
    const list = Array.isArray(holdings.data) ? holdings.data : [];
    for (const h of list) {
      const amount = parseFloat(h.holdAmount || h.amount || '0');
      if (amount > 0 && h.productId) {
        await executor.earnRedeem(h.productId, amount.toFixed(2));
      }
    }
    const assets = await executor.getAccountAssets('funding', 'USDT');
    if (assets.success) {
      const available = parseFloat(((assets.data as any[])?.[0]?.available) || '0');
      if (available > 0) {
        await executor.transfer('funding', 'spot', 'USDT', available.toFixed(2));
      }
    }
  } catch (err) {
    logger.warn(`[AlphaRotator] Earn 赎回失败: ${err}`);
  }
}

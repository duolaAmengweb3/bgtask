/**
 * YieldPilot — 收益导航
 * Earn vs Delta-Neutral 自动路由
 * 让闲置资金永远在收益率最高的池子
 */

import type { BitgetProvider } from '../provider/types.js';
import { OrderExecutor } from '../executor/order-executor.js';
import { compareYields } from '../strategy/yield-comparator.js';
import { createNotifier } from '../notify/notifier.js';
import { logger } from '../utils/logger.js';

export interface YieldPilotConfig {
  budget: number;
  switchThreshold: number; // 切换收益差阈值%
  minHoldHours: number;    // 最小持仓时间
  checkIntervalHours: number;
  symbol: string;
  idleToEarn: boolean;
  riskProfile: string;
  dryRun: boolean;
  skipConfirm?: boolean;
}

const DEFAULTS: YieldPilotConfig = {
  budget: 10000,
  switchThreshold: 5,
  minHoldHours: 72,
  checkIntervalHours: 8,
  symbol: 'BTCUSDT',
  idleToEarn: true,
  riskProfile: 'conservative',
  dryRun: false,
};

type YieldState = 'earn' | 'delta-neutral' | 'idle';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runYieldPilot(
  userConfig: Partial<YieldPilotConfig>,
  provider: BitgetProvider,
): Promise<void> {
  const config = { ...DEFAULTS, ...userConfig };
  const executor = new OrderExecutor(provider);
  const notifier = createNotifier();

  logger.info(`[YieldPilot] 启动 — 预算 ${config.budget}U, 标的 ${config.symbol}`);

  let currentState: YieldState = 'idle';
  let lastSwitchTime = 0;

  // 初始状态检测
  const initialComparison = await compareYields(executor, config.symbol, config.switchThreshold);

  if (initialComparison.bestPool === 'earn' && initialComparison.earnProductId) {
    await parkToEarn(executor, config.budget);
    currentState = 'earn';
    logger.info(`[YieldPilot] 初始状态: Earn (APY ${initialComparison.earnAPY.toFixed(2)}%)`);
  } else if (initialComparison.bestPool === 'delta-neutral') {
    // 启动 SleepYield（但不阻塞）
    currentState = 'delta-neutral';
    logger.info(
      `[YieldPilot] 初始状态: Delta-Neutral (费率年化 ${initialComparison.fundingAPY.toFixed(2)}%)`,
    );
  }

  await notifier.send('yield-pilot', 'info', {
    初始状态: currentState,
    Earn_APY: `${initialComparison.earnAPY.toFixed(2)}%`,
    费率年化: `${initialComparison.fundingAPY.toFixed(2)}%`,
    收益差: `${initialComparison.diff.toFixed(2)}%`,
  });

  // 主循环
  while (true) {
    await sleep(config.checkIntervalHours * 3600 * 1000);

    // 获取最新收益比较
    const comparison = await compareYields(executor, config.symbol, config.switchThreshold);
    const hoursSinceSwitch = (Date.now() - lastSwitchTime) / 3600000;
    const canSwitch = lastSwitchTime === 0 || hoursSinceSwitch >= config.minHoldHours;

    logger.info(
      `[YieldPilot] 状态: ${currentState} | Earn ${comparison.earnAPY.toFixed(2)}% | ` +
      `Funding ${comparison.fundingAPY.toFixed(2)}% | 差值 ${comparison.diff.toFixed(2)}% | ` +
      `可切换: ${canSwitch}`,
    );

    if (!canSwitch) {
      process.send?.({
        type: 'stat',
        data: {
          template: 'yield-pilot',
          state: currentState,
          earnAPY: comparison.earnAPY.toFixed(2),
          fundingAPY: comparison.fundingAPY.toFixed(2),
          canSwitch: false,
          cooldownRemaining: `${(config.minHoldHours - hoursSinceSwitch).toFixed(1)}h`,
        },
      });
      continue;
    }

    // 决策
    if (currentState !== 'delta-neutral' && comparison.bestPool === 'delta-neutral') {
      // 切换到 delta-neutral
      logger.info(`[YieldPilot] 切换: ${currentState} → delta-neutral`);

      if (currentState === 'earn') {
        await redeemFromEarn(executor);
      }

      // 启动 SleepYield 逻辑（这里简化为直接调用）
      // 在实际实现中，这里应该启动 SleepYield 的开仓逻辑
      // 但不进入 SleepYield 的监控循环（由 YieldPilot 自己管理）
      await openDeltaNeutral(executor, config);

      currentState = 'delta-neutral';
      lastSwitchTime = Date.now();

      await notifier.send('yield-pilot', 'switch', {
        从: 'Earn',
        到: 'Delta-Neutral',
        Earn_APY: `${comparison.earnAPY.toFixed(2)}%`,
        费率年化: `${comparison.fundingAPY.toFixed(2)}%`,
        收益差: `${comparison.diff.toFixed(2)}%`,
      });
    } else if (
      currentState !== 'earn' &&
      (comparison.bestPool === 'earn' || comparison.fundingAPY < 0)
    ) {
      // 切换到 Earn
      logger.info(`[YieldPilot] 切换: ${currentState} → earn`);

      if (currentState === 'delta-neutral') {
        await closeDeltaNeutral(executor, config.symbol);
      }

      await parkToEarn(executor, config.budget);
      currentState = 'earn';
      lastSwitchTime = Date.now();

      await notifier.send('yield-pilot', 'switch', {
        从: 'Delta-Neutral',
        到: 'Earn',
        Earn_APY: `${comparison.earnAPY.toFixed(2)}%`,
        费率年化: `${comparison.fundingAPY.toFixed(2)}%`,
      });
    }

    // IPC 上报
    process.send?.({
      type: 'stat',
      data: {
        template: 'yield-pilot',
        state: currentState,
        earnAPY: comparison.earnAPY.toFixed(2),
        fundingAPY: comparison.fundingAPY.toFixed(2),
        canSwitch: true,
        status: 'running',
      },
    });
  }
}

// ===== 辅助函数 =====

async function openDeltaNeutral(executor: OrderExecutor, config: YieldPilotConfig): Promise<void> {
  const budgetPerLeg = config.budget / 2;

  await executor.updateFuturesConfig(config.symbol, 'marginMode', 'isolated');
  await executor.setLeverage(config.symbol, 1);

  const ticker = await executor.getTicker(config.symbol);
  if (!ticker.success) return;

  const price = parseFloat((ticker.data as any).lastPr || (ticker.data as any).last);
  const size = (budgetPerLeg / price).toFixed(6);

  await Promise.all([
    executor.placeSpotOrderFull({ symbol: config.symbol, side: 'buy', orderType: 'market', size }),
    executor.placeFuturesOrderFull({
      symbol: config.symbol, side: 'sell', orderType: 'market', size, marginMode: 'isolated',
    }),
  ]);

  logger.info(`[YieldPilot] Delta-Neutral 开仓: ${config.symbol} @ ${price}, 每腿 ${size}`);
}

async function closeDeltaNeutral(executor: OrderExecutor, symbol: string): Promise<void> {
  // 平合约
  const posResult = await executor.getFuturesPositions(symbol);
  if (posResult.success && posResult.data) {
    const positions = Array.isArray(posResult.data) ? posResult.data : (posResult.data as any).list || [];
    const shortPos = positions.find((p: any) => p.holdSide === 'short');
    if (shortPos) {
      await executor.placeFuturesOrderFull({
        symbol, side: 'buy', orderType: 'market',
        size: shortPos.total || shortPos.available, reduceOnly: 'YES',
      });
    }
  }

  // 卖现货
  const coin = symbol.replace('USDT', '');
  const assets = await executor.getAccountAssets('spot', coin);
  if (assets.success && assets.data) {
    const list = Array.isArray(assets.data) ? assets.data : [];
    const asset = list.find((a: any) => a.coin === coin);
    if (asset) {
      const available = parseFloat(asset.available || '0');
      if (available > 0) {
        await executor.placeSpotOrderFull({
          symbol, side: 'sell', orderType: 'market', size: available.toFixed(6),
        });
      }
    }
  }

  logger.info(`[YieldPilot] Delta-Neutral 平仓完成: ${symbol}`);
}

async function parkToEarn(executor: OrderExecutor, amount: number): Promise<void> {
  try {
    const assets = await executor.getAccountAssets('spot', 'USDT');
    if (!assets.success) return;
    const available = Math.min(parseFloat(((assets.data as any[])?.[0]?.available) || '0'), amount);
    if (available < 10) return;

    await executor.transfer('spot', 'funding', 'USDT', available.toFixed(2));
    const products = await executor.getEarnProducts('USDT');
    if (!products.success || !products.data) return;
    const list = products.data as any[];
    if (list.length > 0) {
      await executor.earnSubscribe(list[0].productId, available.toFixed(2));
    }
  } catch (err) {
    logger.warn(`[YieldPilot] Earn 停泊失败: ${err}`);
  }
}

async function redeemFromEarn(executor: OrderExecutor): Promise<void> {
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
    logger.warn(`[YieldPilot] Earn 赎回失败: ${err}`);
  }
}

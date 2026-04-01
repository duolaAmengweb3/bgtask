/**
 * BitPilot Pro — 全自动驾舱
 * 三引擎调度：SleepYield(60%) + AlphaRotator(30%) + Reserve(10%)
 * 跨池资金联动 + 全局避险
 */

import type { BitgetProvider } from '../provider/types.js';
import { OrderExecutor } from '../executor/order-executor.js';
import { getFearGreedIndex } from '../external/fear-greed.js';
import { compareYields } from '../strategy/yield-comparator.js';
import { scoreAll, allocateByVolatility } from '../strategy/momentum-scorer.js';
import { scanFundingRates, checkLiquidity } from '../strategy/funding-scanner.js';
import { createNotifier } from '../notify/notifier.js';
import { logger } from '../utils/logger.js';

export interface BitPilotProConfig {
  budget: number;
  allocSleepYield: number;   // 稳健仓占比 默认 60
  allocAlphaRotator: number; // 增长仓占比 默认 30
  allocReserve: number;      // 储备仓占比 默认 10
  fearThreshold: number;     // 全局避险阈值
  fearRecovery: number;
  maxDrawdown: number;       // 总资产最大回撤%
  rebalanceCheckHours: number;
  sleepYieldSymbol: string;
  rotatorSymbols: string[];
  rotatorTopN: number;
  riskProfile: string;
  dryRun: boolean;
  skipConfirm?: boolean;
}

const DEFAULTS: BitPilotProConfig = {
  budget: 10000,
  allocSleepYield: 60,
  allocAlphaRotator: 30,
  allocReserve: 10,
  fearThreshold: 15,
  fearRecovery: 25,
  maxDrawdown: 8,
  rebalanceCheckHours: 4,
  sleepYieldSymbol: 'BTCUSDT',
  rotatorSymbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'AVAXUSDT'],
  rotatorTopN: 3,
  riskProfile: 'balanced',
  dryRun: false,
};

interface EngineStatus {
  name: string;
  state: 'running' | 'shelter' | 'idle';
  profit: number;
  action: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runBitPilotPro(
  userConfig: Partial<BitPilotProConfig>,
  provider: BitgetProvider,
): Promise<void> {
  const config = { ...DEFAULTS, ...userConfig };
  const executor = new OrderExecutor(provider);
  const notifier = createNotifier();

  const sleepYieldBudget = config.budget * (config.allocSleepYield / 100);
  const alphaRotatorBudget = config.budget * (config.allocAlphaRotator / 100);
  const reserveBudget = config.budget * (config.allocReserve / 100);

  logger.info(
    `[BitPilot Pro] 启动 — 总预算 ${config.budget}U ` +
    `(稳健 ${sleepYieldBudget}U / 增长 ${alphaRotatorBudget}U / 储备 ${reserveBudget}U)`,
  );

  let globalShelter = false;
  const initialAssets = config.budget;
  let lastDailyReport = 0;

  // 各引擎状态
  const engineStatus: Record<string, EngineStatus> = {
    sleepYield: { name: '睡后引擎', state: 'idle', profit: 0, action: '待启动' },
    alphaRotator: { name: '强势雷达', state: 'idle', profit: 0, action: '待启动' },
    reserve: { name: '储备仓', state: 'idle', profit: 0, action: '待启动' },
  };

  // ===== 初始化：储备仓转入 Earn =====
  await parkToEarn(executor, reserveBudget);
  engineStatus.reserve = { name: '储备仓', state: 'running', profit: 0, action: 'Earn 活期中' };

  // ===== 初始化：启动稳健仓 =====
  const fundingCandidates = await scanFundingRates(
    executor, [config.sleepYieldSymbol], 0.01, 3,
  );

  if (fundingCandidates.length > 0) {
    const liquidity = await checkLiquidity(executor, config.sleepYieldSymbol, 0.05);
    if (liquidity.ok) {
      await openDeltaNeutral(executor, config.sleepYieldSymbol, sleepYieldBudget);
      engineStatus.sleepYield = {
        name: '睡后引擎', state: 'running', profit: 0,
        action: `${config.sleepYieldSymbol} 费率收割中`,
      };
    }
  }

  if (engineStatus.sleepYield.state === 'idle') {
    // 费率不满足，稳健仓也转 Earn
    await parkToEarn(executor, sleepYieldBudget);
    engineStatus.sleepYield = { name: '睡后引擎', state: 'idle', profit: 0, action: 'Earn 待命中' };
  }

  // ===== 初始化：启动增长仓 =====
  const fgi = await getFearGreedIndex();
  if (fgi.value >= config.fearThreshold) {
    const scores = await scoreAll(executor, config.rotatorSymbols);
    if (scores.length > 0) {
      const topScores = scores.slice(0, config.rotatorTopN);
      const allocations = allocateByVolatility(topScores, alphaRotatorBudget);

      for (const alloc of allocations) {
        const ticker = await executor.getTicker(alloc.symbol);
        if (!ticker.success) continue;
        const price = parseFloat((ticker.data as any).lastPr || (ticker.data as any).last);
        const size = (alloc.budget / price).toFixed(6);
        await executor.placeSpotOrderFull({
          symbol: alloc.symbol, side: 'buy', orderType: 'market', size,
        });
      }

      engineStatus.alphaRotator = {
        name: '强势雷达', state: 'running', profit: 0,
        action: `持有 ${topScores.map((s) => s.symbol.replace('USDT', '')).join('/')}`,
      };
    }
  } else {
    await parkToEarn(executor, alphaRotatorBudget);
    engineStatus.alphaRotator = {
      name: '强势雷达', state: 'shelter', profit: 0,
      action: `恐惧避险中 (FGI=${fgi.value})`,
    };
  }

  await notifier.send('bitpilot-pro', 'info', {
    message: '全自动驾舱已启动',
    稳健仓: `${engineStatus.sleepYield.action}`,
    增长仓: `${engineStatus.alphaRotator.action}`,
    储备仓: `${engineStatus.reserve.action}`,
    恐惧指数: fgi.value,
  });

  // ===== 主调度循环 =====
  while (true) {
    await sleep(config.rebalanceCheckHours * 3600 * 1000);

    // 1. 全局资产检查
    const assetsResult = await executor.getAccountAssets('all');
    let totalAssets = config.budget; // fallback
    if (assetsResult.success && assetsResult.data) {
      const allData = assetsResult.data as any;
      // 尝试解析总资产
      if (typeof allData === 'object' && allData.totalEquity) {
        totalAssets = parseFloat(allData.totalEquity);
      }
    }

    const drawdown = ((initialAssets - totalAssets) / initialAssets) * 100;

    // 2. 回撤检查
    if (drawdown > config.maxDrawdown && !globalShelter) {
      logger.warn(`[BitPilot Pro] 回撤 ${drawdown.toFixed(1)}% 超过阈值 ${config.maxDrawdown}%，全局避险`);

      await enterGlobalShelter(executor, config, engineStatus);
      globalShelter = true;

      await notifier.send('bitpilot-pro', 'global_shelter', {
        原因: `回撤 ${drawdown.toFixed(1)}% 超过阈值 ${config.maxDrawdown}%`,
        总资产: `${totalAssets.toFixed(2)} USDT`,
        动作: '所有策略暂停，资金转入 Earn',
      });
      continue;
    }

    // 3. 恐惧指数检查
    const currentFgi = await getFearGreedIndex();

    if (!globalShelter && currentFgi.value < config.fearThreshold) {
      logger.warn(`[BitPilot Pro] 恐惧指数 ${currentFgi.value}，全局避险`);

      await enterGlobalShelter(executor, config, engineStatus);
      globalShelter = true;

      await notifier.send('bitpilot-pro', 'global_shelter', {
        原因: `恐惧指数 ${currentFgi.value}（极度恐惧）`,
        总资产: `${totalAssets.toFixed(2)} USDT`,
        动作: '所有策略暂停，资金转入 Earn',
      });
      continue;
    }

    // 4. 恢复检查
    if (globalShelter && currentFgi.value >= config.fearRecovery && drawdown < config.maxDrawdown / 2) {
      logger.info(`[BitPilot Pro] 恢复条件满足，退出避险，重新启动各引擎`);
      globalShelter = false;

      // 从 Earn 赎回全部资金
      await redeemAllFromEarn(executor);

      // 重新启动稳健仓
      const recoveryCandidates = await scanFundingRates(
        executor, [config.sleepYieldSymbol], 0.01, 3,
      );
      if (recoveryCandidates.length > 0) {
        const liq = await checkLiquidity(executor, config.sleepYieldSymbol, 0.05);
        if (liq.ok) {
          await openDeltaNeutral(executor, config.sleepYieldSymbol, sleepYieldBudget);
          engineStatus.sleepYield = {
            name: '睡后引擎', state: 'running', profit: 0,
            action: `${config.sleepYieldSymbol} 费率收割中`,
          };
        }
      }
      if (engineStatus.sleepYield.state === 'shelter') {
        await parkToEarn(executor, sleepYieldBudget);
        engineStatus.sleepYield = { name: '睡后引擎', state: 'idle', profit: 0, action: 'Earn 待命中' };
      }

      // 重新启动增长仓
      const recoveryScores = await scoreAll(executor, config.rotatorSymbols);
      if (recoveryScores.length > 0) {
        const topScores = recoveryScores.slice(0, config.rotatorTopN);
        const allocations = allocateByVolatility(topScores, alphaRotatorBudget);
        for (const alloc of allocations) {
          const ticker = await executor.getTicker(alloc.symbol);
          if (!ticker.success) continue;
          const price = parseFloat((ticker.data as any).lastPr || (ticker.data as any).last);
          const size = (alloc.budget / price).toFixed(6);
          await executor.placeSpotOrderFull({
            symbol: alloc.symbol, side: 'buy', orderType: 'market', size,
          });
        }
        engineStatus.alphaRotator = {
          name: '强势雷达', state: 'running', profit: 0,
          action: `持有 ${topScores.map((s) => s.symbol.replace('USDT', '')).join('/')}`,
        };
      }

      // 储备仓重新停泊
      await parkToEarn(executor, reserveBudget);
      engineStatus.reserve = { name: '储备仓', state: 'running', profit: 0, action: 'Earn 活期中' };

      await notifier.send('bitpilot-pro', 'recovery', {
        恐惧指数: currentFgi.value,
        回撤: `${drawdown.toFixed(1)}%`,
        动作: '系统已恢复运行，各引擎重新启动',
      });
    }

    // 5. IPC 上报
    process.send?.({
      type: 'stat',
      data: {
        template: 'bitpilot-pro',
        totalAssets: totalAssets.toFixed(2),
        drawdown: drawdown.toFixed(1),
        fearIndex: currentFgi.value,
        globalShelter,
        engines: Object.values(engineStatus),
        status: globalShelter ? 'shelter' : 'running',
      },
    });

    // 6. 每日报告（每 24h）
    const now = Date.now();
    if (now - lastDailyReport > 24 * 3600 * 1000) {
      await notifier.send('bitpilot-pro', 'daily_report', {
        总资产: `${totalAssets.toFixed(2)} USDT`,
        总回撤: `${drawdown.toFixed(2)}%`,
        恐惧指数: `${currentFgi.value} (${currentFgi.classification})`,
        稳健仓: engineStatus.sleepYield.action,
        增长仓: engineStatus.alphaRotator.action,
        储备仓: engineStatus.reserve.action,
        运行状态: globalShelter ? '全局避险中' : '正常运行',
      });
      lastDailyReport = now;
    }
  }
}

// ===== 辅助函数 =====

async function enterGlobalShelter(
  executor: OrderExecutor,
  config: BitPilotProConfig,
  engineStatus: Record<string, EngineStatus>,
): Promise<void> {
  // 平掉所有合约持仓
  const posResult = await executor.getFuturesPositions();
  if (posResult.success && posResult.data) {
    const positions = Array.isArray(posResult.data) ? posResult.data : (posResult.data as any).list || [];
    for (const pos of positions) {
      if (pos.total && parseFloat(pos.total) > 0) {
        const closeSide = pos.holdSide === 'short' ? 'buy' : 'sell';
        await executor.placeFuturesOrderFull({
          symbol: pos.symbol, side: closeSide, orderType: 'market',
          size: pos.total, reduceOnly: 'YES',
        });
      }
    }
  }

  // 卖出所有非 USDT 现货
  for (const symbol of config.rotatorSymbols) {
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
  }

  // 全部 USDT → Earn
  await parkToEarn(executor, config.budget);

  // 更新状态
  engineStatus.sleepYield = { name: '睡后引擎', state: 'shelter', profit: 0, action: '全局避险中' };
  engineStatus.alphaRotator = { name: '强势雷达', state: 'shelter', profit: 0, action: '全局避险中' };
  engineStatus.reserve = { name: '储备仓', state: 'shelter', profit: 0, action: 'Earn 避险中' };
}

async function openDeltaNeutral(
  executor: OrderExecutor,
  symbol: string,
  budget: number,
): Promise<void> {
  const budgetPerLeg = budget / 2;
  await executor.updateFuturesConfig(symbol, 'marginMode', 'isolated');
  await executor.setLeverage(symbol, 1);

  const ticker = await executor.getTicker(symbol);
  if (!ticker.success) return;
  const price = parseFloat((ticker.data as any).lastPr || (ticker.data as any).last);
  const size = (budgetPerLeg / price).toFixed(6);

  await Promise.all([
    executor.placeSpotOrderFull({ symbol, side: 'buy', orderType: 'market', size }),
    executor.placeFuturesOrderFull({
      symbol, side: 'sell', orderType: 'market', size, marginMode: 'isolated',
    }),
  ]);

  logger.info(`[BitPilot Pro] Delta-Neutral 开仓: ${symbol} @ ${price}`);
}

async function redeemAllFromEarn(executor: OrderExecutor): Promise<void> {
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
    // 转回 spot
    const assets = await executor.getAccountAssets('funding', 'USDT');
    if (assets.success) {
      const available = parseFloat(((assets.data as any[])?.[0]?.available) || '0');
      if (available > 0) {
        await executor.transfer('funding', 'spot', 'USDT', available.toFixed(2));
      }
    }
  } catch (err) {
    logger.warn(`[BitPilot Pro] Earn 赎回失败: ${err}`);
  }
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
    logger.warn(`[BitPilot Pro] Earn 停泊失败: ${err}`);
  }
}

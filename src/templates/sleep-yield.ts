/**
 * SleepYield — 睡后引擎
 * Delta-Neutral 资金费率收割策略
 *
 * 现货买入 + 合约等量做空 = Delta 中性
 * 持仓不赚价差，只吃每 8h 结算一次的资金费率
 */

import type { BitgetProvider } from '../provider/types.js';
import { OrderExecutor } from '../executor/order-executor.js';
import { scanFundingRates, checkLiquidity } from '../strategy/funding-scanner.js';
import { createNotifier } from '../notify/notifier.js';
import { runSafetyChecks, incrementDailyTrades } from '../security/safety-gate.js';
import { getRiskProfile } from '../strategy/risk-profile.js';
import { logger } from '../utils/logger.js';

export interface SleepYieldConfig {
  symbols: string[];
  budget: number;
  minFundingRate: number;
  minConsecutive: number;
  maxSpread: number;
  takeProfit: number;
  maxHoldDays: number;
  negativeRateExit: number;
  basisDivergence: number;
  idleToEarn: boolean;
  riskProfile: string;
  dryRun: boolean;
  skipConfirm?: boolean;
}

const DEFAULTS: SleepYieldConfig = {
  symbols: ['BTCUSDT'],
  budget: 1000,
  minFundingRate: 0.001, // 0.001% = 低门槛，适应低费率市场
  minConsecutive: 3,
  maxSpread: 0.05,
  takeProfit: 2,
  maxHoldDays: 30,
  negativeRateExit: 2,
  basisDivergence: 3,
  idleToEarn: true,
  riskProfile: 'conservative',
  dryRun: false,
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runSleepYield(
  userConfig: Partial<SleepYieldConfig>,
  provider: BitgetProvider,
): Promise<void> {
  const config = { ...DEFAULTS, ...userConfig };
  const executor = new OrderExecutor(provider);
  const notifier = createNotifier();
  const profile = getRiskProfile(config.riskProfile);

  logger.info(`[SleepYield] 启动 — 预算 ${config.budget}U, 标的 ${config.symbols.join(',')}`);

  // ===== Phase 1: 扫描并筛选标的 =====
  const candidates = await scanFundingRates(
    executor,
    config.symbols,
    config.minFundingRate,
    config.minConsecutive,
  );

  if (candidates.length === 0) {
    await notifier.send('sleep-yield', 'info', {
      message: '无满足条件的标的，资金将停泊至 Earn',
      symbols: config.symbols,
      minRate: `${config.minFundingRate}%`,
    });

    if (config.idleToEarn) {
      await parkToEarn(executor, config.budget);
    }

    // 进入等待循环：每 8h 重新扫描，找到机会后跳出到外层重启逻辑
    let foundCandidate: typeof candidates[0] | null = null;
    while (!foundCandidate) {
      await sleep(8 * 3600 * 1000);
      const retry = await scanFundingRates(
        executor, config.symbols, config.minFundingRate, config.minConsecutive,
      );
      if (retry.length > 0) {
        foundCandidate = retry[0];
        await notifier.send('sleep-yield', 'opportunity', {
          symbol: foundCandidate.symbol,
          rate: `${foundCandidate.currentRate.toFixed(4)}%`,
          annualized: `${foundCandidate.annualized.toFixed(1)}%`,
        });
        if (config.idleToEarn) await redeemFromEarn(executor);
      }
    }
    // 用找到的候选重新开始（迭代而非递归，由外部 daemon 管理重启）
    return runSleepYield({ ...config, symbols: [foundCandidate.symbol] }, provider);
  }

  const target = candidates[0];
  logger.info(
    `[SleepYield] 选中标的: ${target.symbol}, 费率 ${target.currentRate.toFixed(4)}%, 年化 ${target.annualized.toFixed(1)}%`,
  );

  // ===== Phase 2: 验证流动性 =====
  const liquidity = await checkLiquidity(executor, target.symbol, config.maxSpread);
  if (!liquidity.ok) {
    logger.warn(`[SleepYield] ${target.symbol} 价差 ${liquidity.spread.toFixed(3)}% 超过阈值 ${config.maxSpread}%`);
    await notifier.send('sleep-yield', 'risk_alert', {
      symbol: target.symbol,
      issue: '流动性不足',
      spread: `${liquidity.spread.toFixed(3)}%`,
    });
    return;
  }

  // ===== Phase 3: 设置合约参数 + 同步建仓 =====
  const budgetPerLeg = config.budget / 2;

  // 安全检查
  const safetyResult = await runSafetyChecks({
    provider,
    toolName: 'spot_place_order',
    amount: budgetPerLeg,
    riskProfile: profile,
    symbol: target.symbol,
    side: 'buy',
    dryRun: config.dryRun,
    skipConfirm: config.skipConfirm,
  });

  if (!safetyResult.allowed) {
    logger.info(`[SleepYield] 安全检查未通过: ${safetyResult.reason}`);
    await notifier.send('sleep-yield', 'info', {
      message: `安全检查: ${safetyResult.reason}`,
    });
    return;
  }

  // 设置逐仓 + 1x 杠杆
  await executor.updateFuturesConfig(target.symbol, 'marginMode', 'isolated');
  await executor.setLeverage(target.symbol, 1);

  // 获取当前价格
  const tickerResult = await executor.getTicker(target.symbol);
  if (!tickerResult.success) {
    logger.error(`[SleepYield] 获取价格失败`);
    return;
  }
  const price = parseFloat((tickerResult.data as any).lastPr || (tickerResult.data as any).last);
  const sizePerLeg = budgetPerLeg / price;
  const sizeStr = sizePerLeg.toFixed(6);

  logger.info(`[SleepYield] 开仓: ${target.symbol} @ ${price}, 每腿 ${sizeStr}`);

  // 同步下单
  const [spotResult, futuresResult] = await Promise.all([
    executor.placeSpotOrderFull({
      symbol: target.symbol,
      side: 'buy',
      orderType: 'market',
      size: sizeStr,
    }),
    executor.placeFuturesOrderFull({
      symbol: target.symbol,
      side: 'sell',
      orderType: 'market',
      size: sizeStr,
      marginMode: 'isolated',
    }),
  ]);

  if (!spotResult.success || !futuresResult.success) {
    logger.error(
      `[SleepYield] 开仓失败 — 现货: ${spotResult.error || 'OK'}, 合约: ${futuresResult.error || 'OK'}`,
    );

    // 回滚：如果一腿成功另一腿失败，平掉成功的那腿，避免裸敞口
    if (spotResult.success && !futuresResult.success) {
      logger.warn(`[SleepYield] 回滚：卖出已买入的现货`);
      await executor.placeSpotOrderFull({
        symbol: target.symbol, side: 'sell', orderType: 'market', size: sizeStr,
      });
    }
    if (!spotResult.success && futuresResult.success) {
      logger.warn(`[SleepYield] 回滚：平掉已开的合约空单`);
      await executor.placeFuturesOrderFull({
        symbol: target.symbol, side: 'buy', orderType: 'market', size: sizeStr, reduceOnly: 'YES',
      });
    }

    await notifier.send('sleep-yield', 'error', {
      message: '开仓失败，已回滚',
      spotError: spotResult.error,
      futuresError: futuresResult.error,
    });
    return;
  }

  incrementDailyTrades();

  await notifier.send('sleep-yield', 'entry', {
    标的: target.symbol,
    入场价格: `${price} USDT`,
    每腿数量: sizeStr,
    当前费率: `${target.currentRate.toFixed(4)}%/8h`,
    年化: `${target.annualized.toFixed(1)}%`,
    预算: `${config.budget} USDT`,
  });

  // ===== Phase 4: 持续监控循环 =====
  const startTime = Date.now();
  let totalFundingIncome = 0;
  let consecutiveNegative = 0;
  let lastSettlementNotify = 0;

  while (true) {
    await sleep(30 * 60 * 1000); // 每 30 分钟检查

    // 4.1 检查费率
    const rateResult = await executor.getFundingRate(target.symbol, false);
    if (rateResult.success) {
      const currentRate = parseFloat((rateResult.data as any).fundingRate || '0') * 100;

      if (currentRate < 0) {
        consecutiveNegative++;
        if (consecutiveNegative >= config.negativeRateExit) {
          await closePosition(executor, target.symbol);
          await notifier.send('sleep-yield', 'exit', {
            原因: '连续负费率',
            连续期数: consecutiveNegative,
            累计收益: `${totalFundingIncome.toFixed(2)} USDT`,
          });
          break;
        }
      } else {
        consecutiveNegative = 0;

        // 费率每 8h 结算一次，只在结算窗口（上次通知后 >7.5h）才计入收入
        // 防止 30 分钟轮询导致收入 16x 膨胀
        const now = Date.now();
        if (now - lastSettlementNotify > 7.5 * 3600 * 1000) {
          const income = currentRate * sizePerLeg * price / 100;
          totalFundingIncome += income;

          await notifier.send('sleep-yield', 'funding_settled', {
            本次收入: `+${income.toFixed(2)} USDT`,
            累计收入: `+${totalFundingIncome.toFixed(2)} USDT`,
            当前费率: `${currentRate.toFixed(4)}%/8h`,
            持仓天数: ((now - startTime) / 86400000).toFixed(1),
          });
          lastSettlementNotify = now;
        }
      }
    }

    // 4.2 检查基差偏移
    const [spotPrice, futuresPrice] = await Promise.all([
      executor.getTicker(target.symbol),
      executor.getFuturesTicker(target.symbol),
    ]);

    if (spotPrice.success && futuresPrice.success) {
      const sp = parseFloat((spotPrice.data as any).lastPr || (spotPrice.data as any).last);
      const fp = parseFloat((futuresPrice.data as any).lastPr || (futuresPrice.data as any).last);
      const divergence = Math.abs(sp - fp) / sp * 100;

      if (divergence > config.basisDivergence) {
        await closePosition(executor, target.symbol);
        await notifier.send('sleep-yield', 'exit', {
          原因: '基差偏移超标',
          偏移: `${divergence.toFixed(2)}%`,
          阈值: `${config.basisDivergence}%`,
          累计收益: `${totalFundingIncome.toFixed(2)} USDT`,
        });
        break;
      }
    }

    // 4.3 检查止盈
    const profitPercent = (totalFundingIncome / config.budget) * 100;
    if (profitPercent >= config.takeProfit) {
      await closePosition(executor, target.symbol);
      await notifier.send('sleep-yield', 'exit', {
        原因: '止盈达标',
        收益率: `${profitPercent.toFixed(2)}%`,
        累计收益: `${totalFundingIncome.toFixed(2)} USDT`,
      });
      break;
    }

    // 4.4 检查持仓时长
    const holdDays = (Date.now() - startTime) / 86400000;
    if (holdDays >= config.maxHoldDays) {
      await closePosition(executor, target.symbol);
      await notifier.send('sleep-yield', 'exit', {
        原因: '持仓到期',
        天数: holdDays.toFixed(1),
        累计收益: `${totalFundingIncome.toFixed(2)} USDT`,
      });
      break;
    }

    // 4.5 IPC 上报状态
    process.send?.({
      type: 'stat',
      data: {
        template: 'sleep-yield',
        symbol: target.symbol,
        totalFundingIncome: totalFundingIncome.toFixed(2),
        holdDays: holdDays.toFixed(1),
        consecutiveNegative,
        status: 'running',
      },
    });
  }

  // ===== Phase 5: 闲置资金停泊 =====
  if (config.idleToEarn) {
    await parkToEarn(executor, config.budget);
    await notifier.send('sleep-yield', 'info', { message: '闲置资金已转入 Earn 理财' });
  }
}

/** 平仓两腿 */
async function closePosition(executor: OrderExecutor, symbol: string): Promise<void> {
  // 1. 查询合约持仓
  const posResult = await executor.getFuturesPositions(symbol);
  if (posResult.success && posResult.data) {
    const positions = Array.isArray(posResult.data) ? posResult.data : (posResult.data as any).list || [];
    const shortPos = positions.find((p: any) => p.holdSide === 'short');
    if (shortPos) {
      await executor.placeFuturesOrderFull({
        symbol,
        side: 'buy',
        orderType: 'market',
        size: shortPos.total || shortPos.available,
        reduceOnly: 'YES',
      });
    }
  }

  // 2. 查询现货余额
  const coin = symbol.replace('USDT', '');
  const assetsResult = await executor.getAccountAssets('spot', coin);
  if (assetsResult.success && assetsResult.data) {
    const assets = Array.isArray(assetsResult.data) ? assetsResult.data : [];
    const coinAsset = assets.find((a: any) => a.coin === coin || a.coinName === coin);
    if (coinAsset) {
      const available = parseFloat(coinAsset.available || '0');
      if (available > 0) {
        await executor.placeSpotOrderFull({
          symbol,
          side: 'sell',
          orderType: 'market',
          size: available.toFixed(6),
        });
      }
    }
  }

  logger.info(`[SleepYield] 两腿平仓完成: ${symbol}`);
}

/** 资金停泊到 Earn */
async function parkToEarn(executor: OrderExecutor, amount: number): Promise<void> {
  try {
    // 查询 spot 可用 USDT
    const assets = await executor.getAccountAssets('spot', 'USDT');
    if (!assets.success) return;

    const available = Math.min(
      parseFloat(((assets.data as any[])?.[0]?.available) || '0'),
      amount,
    );
    if (available < 10) return;

    // 转到 funding 账户
    await executor.transfer('spot', 'funding', 'USDT', available.toFixed(2));

    // 查询 Earn 产品
    const products = await executor.getEarnProducts('USDT');
    if (!products.success || !products.data) return;

    const productList = products.data as any[];
    if (productList.length === 0) return;

    const product = productList[0];
    await executor.earnSubscribe(product.productId, available.toFixed(2));

    logger.info(`[SleepYield] ${available.toFixed(2)} USDT 已停泊至 Earn`);
  } catch (err) {
    logger.warn(`[SleepYield] Earn 停泊失败: ${err}`);
  }
}

/** 从 Earn 赎回 */
async function redeemFromEarn(executor: OrderExecutor): Promise<void> {
  try {
    const holdings = await executor.getEarnHoldings('USDT');
    if (!holdings.success || !holdings.data) return;

    const holdingList = Array.isArray(holdings.data) ? holdings.data : [];
    for (const h of holdingList) {
      const amount = parseFloat(h.holdAmount || h.amount || '0');
      if (amount > 0 && h.productId) {
        await executor.earnRedeem(h.productId, amount.toFixed(2));
      }
    }

    // 转回 spot 账户
    const assets = await executor.getAccountAssets('funding', 'USDT');
    if (assets.success) {
      const available = parseFloat(((assets.data as any[])?.[0]?.available) || '0');
      if (available > 0) {
        await executor.transfer('funding', 'spot', 'USDT', available.toFixed(2));
      }
    }

    logger.info(`[SleepYield] Earn 赎回完成`);
  } catch (err) {
    logger.warn(`[SleepYield] Earn 赎回失败: ${err}`);
  }
}

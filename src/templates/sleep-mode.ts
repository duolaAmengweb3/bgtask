import { PriceMonitor } from '../monitor/price-monitor.js';
import { TriggerLimiter } from '../strategy/trigger-limit.js';
import { RISK_PROFILES } from '../strategy/risk-profile.js';
import { OrderExecutor } from '../executor/order-executor.js';
import { runSafetyChecks, incrementDailyTrades } from '../security/safety-gate.js';
import type { BitgetProvider } from '../provider/types.js';
import { logger } from '../utils/logger.js';

export interface SleepModeConfig {
  symbol: string;
  triggerType: 'price_drop' | 'price_rise';
  triggerValue: number;
  action: 'buy' | 'sell' | 'alert_only';
  amount: number;
  orderType: 'market' | 'limit';
  riskProfile: 'conservative' | 'balanced' | 'aggressive';
  maxTriggers: number;
  cooldown: number;
  checkPosition: boolean;
  volatilityGuard: number;
  duration: number;
  dryRun?: boolean;
  skipConfirm?: boolean;
}

export async function runSleepMode(
  config: SleepModeConfig,
  provider: BitgetProvider
): Promise<void> {
  const executor = new OrderExecutor(provider);
  const risk = RISK_PROFILES[config.riskProfile];
  const limiter = new TriggerLimiter(config.maxTriggers, config.cooldown);
  const monitor = new PriceMonitor();

  logger.info('========================================');
  logger.info('睡觉模式已启动');
  logger.info(`监控标的: ${config.symbol}`);
  logger.info(`触发条件: ${config.triggerType} ${config.triggerValue}%`);
  logger.info(`执行动作: ${config.action} ${config.amount} USDT`);
  logger.info(`风险档位: ${risk.name}`);
  logger.info(`Provider: ${provider.name}`);
  logger.info(`Dry-run: ${config.dryRun ? '是' : '否'}`);
  logger.info('========================================');

  const tickerResult = await executor.getTicker(config.symbol);
  if (!tickerResult.success) {
    logger.error('无法获取初始价格，启动失败');
    return;
  }
  const tickerData = (tickerResult.data as any)?.data;
  const ticker = Array.isArray(tickerData) ? tickerData[0] : tickerData;
  const basePrice = parseFloat(ticker?.lastPr ?? ticker?.last ?? '0');
  logger.info(`基准价格: ${basePrice}`);

  const endTime = Date.now() + config.duration * 1000;

  await monitor.start([config.symbol]);

  monitor.on('price', async (update) => {
    if (Date.now() >= endTime) {
      logger.info('运行时间到，睡觉模式结束');
      monitor.stop();
      return;
    }

    const triggered = monitor.checkTrigger(config.symbol, update.price, {
      type: config.triggerType,
      value: config.triggerValue,
      basePrice,
    });
    if (!triggered) return;

    const changePercent = ((update.price - basePrice) / basePrice) * 100;
    logger.warn(`触发条件命中! ${config.symbol} 变动 ${changePercent.toFixed(2)}%`);

    // IPC: 报告触发事件
    process.send?.({ type: 'stat', event: 'trigger' });

    // 触发次数/冷却检查
    const limitCheck = limiter.canTrigger();
    if (!limitCheck.allowed) {
      logger.info(`跳过: ${limitCheck.reason}`);
      process.send?.({ type: 'stat', event: 'skipped_by_strategy' });
      return;
    }

    // 波动率守护
    if (config.volatilityGuard > 0 && Math.abs(changePercent) > config.volatilityGuard) {
      logger.warn(`波动率 ${Math.abs(changePercent).toFixed(2)}% 超过守护阈值 ${config.volatilityGuard}%，仅提醒不执行`);
      limiter.recordTrigger();
      process.send?.({ type: 'stat', event: 'skipped_by_strategy' });
      return;
    }

    // 仅提醒模式
    if (config.action === 'alert_only') {
      logger.info(`[仅提醒] ${config.symbol} 价格 ${update.price}，变动 ${changePercent.toFixed(2)}%`);
      limiter.recordTrigger();
      return;
    }

    // 安全检查链（含权限/风控/仓位/金额等全部检查）
    const safetyResult = await runSafetyChecks({
      provider,
      toolName: 'spot_place_order',
      amount: config.amount,
      riskProfile: risk,
      symbol: config.symbol,
      side: config.action,
      dryRun: config.dryRun ?? false,
      skipConfirm: config.skipConfirm,
    });

    if (!safetyResult.allowed) {
      logger.warn(`安全检查未通过: ${safetyResult.reason}`);
      limiter.recordTrigger();
      process.send?.({ type: 'stat', event: 'skipped_by_strategy' });
      return;
    }

    // 执行下单
    logger.info(`执行下单: ${config.action} ${config.amount} USDT ${config.symbol}`);
    const orderResult = await executor.placeSpotOrder({
      symbol: config.symbol,
      side: config.action,
      orderType: config.orderType,
      size: String(config.amount),
    });

    if (orderResult.success) {
      logger.info('下单成功');
      incrementDailyTrades();
      process.send?.({ type: 'stat', event: 'order_executed' });
    } else {
      logger.error(`下单失败: ${orderResult.error}`);
      process.send?.({ type: 'error', message: orderResult.error ?? '下单失败' });
    }

    limiter.recordTrigger();
  });

  monitor.on('error', (err) => logger.error(`监控错误: ${err.message}`));
  monitor.on('fatal', (err) => {
    logger.error(`致命错误: ${err.message}`);
    process.send?.({ type: 'error', message: err.message });
    monitor.stop();
  });
}

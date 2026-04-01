import { EventDetector } from '../monitor/event-detector.js';
import { TriggerLimiter } from '../strategy/trigger-limit.js';
import { RISK_PROFILES } from '../strategy/risk-profile.js';
import { OrderExecutor } from '../executor/order-executor.js';
import { runSafetyChecks, incrementDailyTrades } from '../security/safety-gate.js';
import type { BitgetProvider } from '../provider/types.js';
import { logger } from '../utils/logger.js';

export interface EventModeConfig {
  symbol: string;
  eventType: string;
  threshold: number;
  window: number;
  action: string;
  reducePercent: number;
  positionFilter: string;
  allowedActions: string;
  blockActions: string;
  eventCooldown: number;
  allowExtExecution: boolean;
  riskProfile?: string;
  dryRun?: boolean;
  skipConfirm?: boolean;
}

export async function runEventMode(
  config: EventModeConfig,
  provider: BitgetProvider
): Promise<void> {
  const executor = new OrderExecutor(provider);
  const limiter = new TriggerLimiter(0, config.eventCooldown);
  const detector = new EventDetector(provider);
  const risk = RISK_PROFILES[config.riskProfile ?? 'conservative'];

  const isExtEvent = config.eventType.startsWith('ext:');
  const allowedActions = config.allowedActions?.split(',') ?? [];
  const blockActions = config.blockActions?.split(',') ?? [];

  logger.info('========================================');
  logger.info('事件模式已启动');
  logger.info(`监控标的: ${config.symbol}`);
  logger.info(`事件类型: ${config.eventType}${isExtEvent ? ' (扩展事件)' : ''}`);
  logger.info(`触发阈值: ${config.threshold}%`);
  logger.info(`响应动作: ${config.action}`);
  logger.info(`风险档位: ${risk.name}`);
  logger.info(`Provider: ${provider.name}`);
  logger.info('========================================');

  await detector.start([config.symbol], {
    priceThreshold: config.threshold,
    volumeThreshold: config.threshold,
    window: config.window,
  });

  detector.on('event', async (event) => {
    if (event.type !== config.eventType && !config.eventType.startsWith('ext:')) {
      return;
    }

    logger.warn(`事件触发: ${event.details} [${event.severity}]`);
    process.send?.({ type: 'stat', event: 'trigger' });

    const limitCheck = limiter.canTrigger();
    if (!limitCheck.allowed) {
      logger.info(`跳过: ${limitCheck.reason}`);
      process.send?.({ type: 'stat', event: 'skipped_by_strategy' });
      return;
    }

    if (isExtEvent && !config.allowExtExecution) {
      logger.info(`[扩展事件] 仅提醒: ${event.details}`);
      limiter.recordTrigger();
      return;
    }

    if (blockActions.includes(config.action)) {
      logger.warn(`动作 ${config.action} 在禁止列表中，跳过`);
      process.send?.({ type: 'stat', event: 'skipped_by_strategy' });
      return;
    }

    if (allowedActions.length > 0 && !allowedActions.includes(config.action)) {
      logger.warn(`动作 ${config.action} 不在允许列表中，跳过`);
      process.send?.({ type: 'stat', event: 'skipped_by_strategy' });
      return;
    }

    if (config.dryRun || config.action === 'alert_only') {
      logger.info(`[${config.dryRun ? 'Dry-run' : '仅提醒'}] ${event.details}`);
      limiter.recordTrigger();
      return;
    }

    if (config.action === 'reduce_position') {
      await handleReducePosition(executor, provider, config, risk);
    } else if (config.action === 'close_position') {
      await handleClosePosition(executor, provider, config, risk);
    } else if (config.action === 'pause_trading') {
      logger.info('暂停交易模式已启用');
    }

    limiter.recordTrigger();
  });

  detector.on('error', (err) => logger.error(`检测器错误: ${err}`));
}

async function handleReducePosition(
  executor: OrderExecutor,
  provider: BitgetProvider,
  config: EventModeConfig,
  risk: any
): Promise<void> {
  const posResult = await executor.getPositions();
  if (!posResult.success) {
    logger.error('获取仓位失败，无法减仓');
    return;
  }

  const positions = (posResult.data as any)?.data ?? [];
  const filtered = positions.filter((p: any) => {
    if (config.positionFilter === 'high_leverage') {
      return parseFloat(p.leverage || '1') >= 10;
    }
    return p.symbol?.includes(config.symbol.replace('USDT', ''));
  });

  for (const pos of filtered) {
    const reduceSize = (parseFloat(pos.size || '0') * config.reducePercent / 100).toFixed(4);
    const side = pos.side === 'long' ? 'sell' : 'buy';
    const amount = parseFloat(reduceSize);

    // 安全检查
    const safetyResult = await runSafetyChecks({
      provider,
      toolName: 'futures_place_order',
      amount,
      riskProfile: risk,
      symbol: pos.symbol,
      side: side as 'buy' | 'sell',
      dryRun: config.dryRun ?? false,
      skipConfirm: config.skipConfirm,
    });

    if (!safetyResult.allowed) {
      logger.warn(`安全检查未通过: ${safetyResult.reason}`);
      process.send?.({ type: 'stat', event: 'skipped_by_strategy' });
      continue;
    }

    logger.info(`减仓: ${pos.symbol} ${side} ${reduceSize}`);
    const result = await executor.placeFuturesOrder({
      symbol: pos.symbol,
      side,
      orderType: 'market',
      size: reduceSize,
    });

    if (result.success) {
      logger.info('减仓成功');
      incrementDailyTrades();
      process.send?.({ type: 'stat', event: 'order_executed' });
    } else {
      logger.error(`减仓失败: ${result.error}`);
    }
  }
}

async function handleClosePosition(
  executor: OrderExecutor,
  provider: BitgetProvider,
  config: EventModeConfig,
  risk: any
): Promise<void> {
  const posResult = await executor.getPositions();
  if (!posResult.success) {
    logger.error('获取仓位失败，无法平仓');
    return;
  }

  const positions = (posResult.data as any)?.data ?? [];
  for (const pos of positions) {
    if (!pos.symbol?.includes(config.symbol.replace('USDT', ''))) continue;

    const side = pos.side === 'long' ? 'sell' : 'buy';

    const safetyResult = await runSafetyChecks({
      provider,
      toolName: 'futures_place_order',
      amount: parseFloat(pos.size || '0'),
      riskProfile: risk,
      symbol: pos.symbol,
      side: side as 'buy' | 'sell',
      dryRun: config.dryRun ?? false,
      skipConfirm: config.skipConfirm,
    });

    if (!safetyResult.allowed) {
      logger.warn(`安全检查未通过: ${safetyResult.reason}`);
      process.send?.({ type: 'stat', event: 'skipped_by_strategy' });
      continue;
    }

    logger.info(`平仓: ${pos.symbol} ${side} ${pos.size}`);
    const result = await executor.placeFuturesOrder({
      symbol: pos.symbol,
      side,
      orderType: 'market',
      size: pos.size,
    });

    if (result.success) {
      logger.info('平仓成功');
      incrementDailyTrades();
      process.send?.({ type: 'stat', event: 'order_executed' });
    } else {
      logger.error(`平仓失败: ${result.error}`);
    }
  }
}

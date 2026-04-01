import { OrderExecutor } from '../executor/order-executor.js';
import { RISK_PROFILES } from '../strategy/risk-profile.js';
import { runSafetyChecks, incrementDailyTrades } from '../security/safety-gate.js';
import type { BitgetProvider } from '../provider/types.js';
import { logger } from '../utils/logger.js';

export interface CopyModeConfig {
  sortBy: 'roi' | 'winrate' | 'roi_drawdown_ratio' | 'drawdown';
  period: string;
  minWinrate: number;
  maxDrawdown: number;
  budget: number;
  maxPerTrader: number;
  allocation: 'equal' | 'balanced' | 'weighted';
  stopLossTrigger: number;
  maxDrawdownStop: number;
  autoExecute: boolean;
  dryRun: boolean;
  riskProfile?: string;
}

interface TraderInfo {
  traderId: string;
  nickname: string;
  roi: number;
  winRate: number;
  maxDrawdown: number;
  totalTrades: number;
  followers: number;
  score?: number;
  allocatedBudget?: number;
}

export async function runCopyMode(
  config: CopyModeConfig,
  provider: BitgetProvider
): Promise<void> {
  const executor = new OrderExecutor(provider);
  const risk = RISK_PROFILES[config.riskProfile ?? 'conservative'];

  logger.info('========================================');
  logger.info('复制模式已启动');
  logger.info(`筛选周期: ${config.period}`);
  logger.info(`排序方式: ${config.sortBy}`);
  logger.info(`总预算: ${config.budget} USDT`);
  logger.info(`单交易员上限: ${config.maxPerTrader} USDT`);
  logger.info(`风险档位: ${risk.name}`);
  logger.info(`Provider: ${provider.name}`);
  logger.info('========================================');

  // Step 1: 获取交易员列表
  logger.info('正在获取交易员列表...');
  const tradersResult = await executor.getTraders();

  if (!tradersResult.success) {
    logger.error(`获取交易员列表失败: ${tradersResult.error}`);
    return;
  }

  const rawTraders = (tradersResult.data as any)?.data ?? [];
  logger.info(`获取到 ${rawTraders.length} 个交易员`);

  // Step 2: 筛选
  let traders: TraderInfo[] = rawTraders
    .map((t: any) => {
      // 从 columnList 提取 ROI（Bitget v2 API 格式）
      let roi = parseFloat(t.roi || t.totalRoi || '0');
      if (t.columnList && Array.isArray(t.columnList)) {
        const roiCol = t.columnList.find((c: any) => c.describe === 'ROI');
        if (roiCol) roi = parseFloat(roiCol.value || '0');
      }

      // winRate/maxDrawdown: API 返回的 averageWinRate 和 maxCallbackRate 已是百分比
      const winRate = parseFloat(t.averageWinRate || t.winRate || t.winRatio || '0');
      const maxDrawdown = parseFloat(t.maxCallbackRate || t.maxDrawdown || t.mdd || '0');

      return {
        traderId: t.traderId || t.uid,
        nickname: t.traderName || t.nickname || 'Unknown',
        roi,
        winRate,
        maxDrawdown,
        totalTrades: parseInt(t.tradeCount || t.totalTrades || '0'),
        followers: parseInt(t.totalFollowers || t.followers || t.followerCount || '0'),
      };
    })
    .filter((t: TraderInfo) =>
      t.winRate >= config.minWinrate &&
      t.maxDrawdown <= config.maxDrawdown
    );

  logger.info(`筛选后剩余 ${traders.length} 个交易员`);

  if (traders.length === 0) {
    logger.warn('没有符合条件的交易员');
    logger.info('');
    logger.info('========== 被过滤的交易员（前5名）==========');
    const allParsed: TraderInfo[] = rawTraders.map((t: any) => {
      let roi = parseFloat(t.roi || t.totalRoi || '0');
      if (t.columnList && Array.isArray(t.columnList)) {
        const roiCol = t.columnList.find((c: any) => c.describe === 'ROI');
        if (roiCol) roi = parseFloat(roiCol.value || '0');
      }
      const winRate = parseFloat(t.averageWinRate || t.winRate || t.winRatio || '0');
      const maxDrawdown = parseFloat(t.maxCallbackRate || t.maxDrawdown || t.mdd || '0');
      return {
        traderId: t.traderId || t.uid,
        nickname: t.traderName || t.nickname || 'Unknown',
        roi, winRate, maxDrawdown,
        totalTrades: parseInt(t.tradeCount || t.totalTrades || '0'),
        followers: parseInt(t.totalFollowers || t.followers || t.followerCount || '0'),
      };
    });
    allParsed.sort((a, b) => b.roi - a.roi);
    for (const t of allParsed.slice(0, 5)) {
      const failWin = t.winRate < config.minWinrate;
      const failDD = t.maxDrawdown > config.maxDrawdown;
      const reasons = [
        failWin ? `胜率 ${t.winRate.toFixed(1)}% < ${config.minWinrate}%` : null,
        failDD ? `回撤 ${t.maxDrawdown.toFixed(1)}% > ${config.maxDrawdown}%` : null,
      ].filter(Boolean).join(', ');
      logger.info(`${t.nickname}: ROI ${t.roi.toFixed(2)}% | 胜率 ${t.winRate.toFixed(1)}% | 回撤 ${t.maxDrawdown.toFixed(1)}% → 未通过: ${reasons}`);
    }
    logger.info('');
    logger.info(`建议: 尝试放宽条件，例如 --min-winrate ${Math.max(config.minWinrate - 10, 30)} --max-drawdown ${Math.min(config.maxDrawdown + 10, 50)}`);
    return;
  }

  // Step 3: 评分排序
  traders = traders.map(t => ({ ...t, score: calculateScore(t, config.sortBy) }));
  traders.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

  // Step 4: 预算分配
  traders = allocateBudget(traders, config);

  // Step 5: 输出推荐结果
  logger.info('');
  logger.info('========== 推荐结果 ==========');
  for (const t of traders) {
    if (!t.allocatedBudget || t.allocatedBudget <= 0) continue;
    logger.info(`${t.nickname} (${t.traderId})`);
    logger.info(`  ROI: ${t.roi.toFixed(2)}% | 胜率: ${t.winRate.toFixed(1)}% | 最大回撤: ${t.maxDrawdown.toFixed(1)}%`);
    logger.info(`  评分: ${t.score?.toFixed(2)} | 分配预算: ${t.allocatedBudget} USDT`);
    logger.info('');
  }

  // Step 6: 执行或仅推荐
  if (config.dryRun) {
    logger.info('[Dry Run] 仅输出推荐结果，不执行跟单');
    return;
  }

  if (!config.autoExecute) {
    logger.info('未启用自动执行，请手动确认后在 App 中跟单');
    return;
  }

  // 自动执行跟单
  logger.info('正在执行跟单...');
  for (const t of traders) {
    if (!t.allocatedBudget || t.allocatedBudget <= 0) continue;

    // 安全检查
    const safetyResult = await runSafetyChecks({
      provider,
      toolName: 'copy_place_order',
      amount: t.allocatedBudget,
      riskProfile: risk,
      symbol: 'COPY',
      side: 'buy',
      dryRun: false,
    });

    if (!safetyResult.allowed) {
      logger.warn(`安全检查未通过 (${t.nickname}): ${safetyResult.reason}`);
      process.send?.({ type: 'stat', event: 'skipped_by_strategy' });
      continue;
    }

    const result = await executor.placeCopyOrder({
      traderId: t.traderId,
      amount: t.allocatedBudget,
    });

    if (result.success) {
      logger.info(`已跟单 ${t.nickname}，预算 ${t.allocatedBudget} USDT`);
      incrementDailyTrades();
      process.send?.({ type: 'stat', event: 'order_executed' });
    } else {
      logger.error(`跟单 ${t.nickname} 失败: ${result.error}`);
      if (result.error?.includes('unavailable') || result.error?.includes('permission')) {
        logger.warn('跟单 API 可能暂时不可用，请在 Bitget App 中手动跟单');
        break;
      }
    }
  }
}

function calculateScore(trader: TraderInfo, sortBy: string): number {
  switch (sortBy) {
    case 'roi': return trader.roi;
    case 'winrate': return trader.winRate;
    case 'drawdown': return 100 - trader.maxDrawdown;
    case 'roi_drawdown_ratio':
      return trader.maxDrawdown > 0 ? trader.roi / trader.maxDrawdown : trader.roi;
    default: return trader.roi;
  }
}

function allocateBudget(traders: TraderInfo[], config: CopyModeConfig): TraderInfo[] {
  let remaining = config.budget;
  const maxTraders = Math.floor(config.budget / 50);
  const selected = traders.slice(0, Math.min(traders.length, maxTraders));
  const totalScore = selected.reduce((sum, t) => sum + (t.score ?? 0), 0);

  return selected.map(t => {
    let budget: number;
    switch (config.allocation) {
      case 'equal':
        budget = Math.min(config.budget / selected.length, config.maxPerTrader);
        break;
      case 'weighted':
        budget = totalScore > 0
          ? Math.min((t.score! / totalScore) * config.budget, config.maxPerTrader)
          : config.budget / selected.length;
        break;
      case 'balanced':
      default: {
        const weighted = totalScore > 0 ? (t.score! / totalScore) * config.budget * 0.7 : 0;
        const equal = (config.budget * 0.3) / selected.length;
        budget = Math.min(weighted + equal, config.maxPerTrader);
        break;
      }
    }
    budget = Math.min(budget, remaining);
    budget = Math.floor(budget);
    remaining -= budget;
    return { ...t, allocatedBudget: budget };
  });
}

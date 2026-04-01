import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import type { BitgetProvider } from '../provider/types.js';
import type { RiskProfile } from '../strategy/risk-profile.js';
import { getTotalAssets } from '../strategy/risk-profile.js';
import { getPermissionLevel, isDangerTool } from './permissions.js';
import { checkPositionConflict } from '../strategy/position-check.js';
import { logger } from '../utils/logger.js';

interface SafetyCheckParams {
  provider: BitgetProvider;
  toolName: string;
  amount: number;
  riskProfile: RiskProfile;
  symbol: string;
  side: 'buy' | 'sell';
  dryRun: boolean;
  skipConfirm?: boolean;
}

interface SafetyResult {
  allowed: boolean;
  reason?: string;
}

// ==================== 每日交易计数（持久化） ====================

const DATA_DIR = join(homedir(), '.bgtask');

function getDailyKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function getDailyFilePath(): string {
  return join(DATA_DIR, `daily-trades-${getDailyKey()}.json`);
}

function getDailyTrades(): number {
  try {
    const raw = readFileSync(getDailyFilePath(), 'utf-8');
    const data = JSON.parse(raw);
    return data.count ?? 0;
  } catch {
    return 0;
  }
}

/**
 * 增加每日交易计数。仅在订单执行成功后调用。
 */
export function incrementDailyTrades(): void {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    const current = getDailyTrades();
    writeFileSync(getDailyFilePath(), JSON.stringify({ date: getDailyKey(), count: current + 1 }));
  } catch (err) {
    logger.warn(`写入每日交易计数失败: ${err}`);
  }
}

// ==================== 交互式确认 ====================

async function confirmAction(message: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise<boolean>((resolve) => {
    rl.question(`${message} (y/N): `, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase() === 'y');
    });
  });
}

// ==================== 安全检查链 ====================

/**
 * 交易前安全检查链。
 * 所有 TRADE 级操作执行前必须通过全部检查。
 *
 * 检查顺序：
 * 1. DANGER 工具硬禁止
 * 2. dry-run 检查
 * 3. 每日交易次数上限
 * 4. 风险档位仓位比例检查
 * 5. 金额阈值检查（daemon 模式自动拒绝大额，前台模式交互确认）
 * 6. 仓位冲突检查
 *
 * 注意：不再自动 increment 每日计数。调用方应在订单成功后调用 incrementDailyTrades()。
 */
export async function runSafetyChecks(params: SafetyCheckParams): Promise<SafetyResult> {
  const { provider, toolName, amount, riskProfile, symbol, side, dryRun, skipConfirm } = params;

  // 1. DANGER 工具硬禁止
  if (isDangerTool(toolName)) {
    return { allowed: false, reason: `工具 ${toolName} 为 DANGER 级别，bgtask 永不调用` };
  }

  // 2. dry-run 直接放行（但不实际执行）
  if (dryRun) {
    logger.info(`[Dry-run] 安全检查通过，但不实际执行`);
    return { allowed: false, reason: 'dry-run 模式' };
  }

  const level = getPermissionLevel(toolName);

  // 3. 每日交易次数上限
  if (level === 'TRADE') {
    const today = getDailyTrades();
    if (today >= riskProfile.maxDailyTrades) {
      return {
        allowed: false,
        reason: `已达每日最大交易次数 ${riskProfile.maxDailyTrades}（今日已执行 ${today} 次）`,
      };
    }
  }

  // 4. 风险档位仓位比例检查
  if (level === 'TRADE' && amount > 0) {
    const totalAssets = await getTotalAssets(provider);
    if (totalAssets > 0) {
      const positionPercent = (amount / totalAssets) * 100;
      if (positionPercent > riskProfile.maxPositionPercent) {
        return {
          allowed: false,
          reason: `单笔金额 ${amount} USDT 占总资产 ${positionPercent.toFixed(1)}%，` +
            `超过 ${riskProfile.name} 档上限 ${riskProfile.maxPositionPercent}%`,
        };
      }
    }
  }

  // 5. 金额阈值检查
  if (amount > riskProfile.confirmThresholdUsdt) {
    const isInteractive = process.stdin.isTTY === true;
    if (!isInteractive) {
      // daemon 模式下无法交互确认，自动拒绝大额
      return {
        allowed: false,
        reason: `金额 ${amount} USDT 超过确认阈值 ${riskProfile.confirmThresholdUsdt} USDT，` +
          `后台模式下自动拒绝（请在前台模式运行或调整风险档位）`,
      };
    }
    // 前台模式：--confirm 跳过确认，否则阻塞等待用户输入
    if (skipConfirm) {
      logger.warn(`金额 ${amount} USDT 超过确认阈值，--confirm 已跳过人工确认`);
    } else {
      const confirmed = await confirmAction(
        `金额 ${amount} USDT 超过 ${riskProfile.name} 档确认阈值 ${riskProfile.confirmThresholdUsdt} USDT，是否继续?`
      );
      if (!confirmed) {
        return { allowed: false, reason: '用户取消操作' };
      }
    }
  }

  // 6. 仓位冲突检查
  if (riskProfile.requirePositionCheck) {
    const posCheck = await checkPositionConflict(provider, symbol, side);
    if (posCheck.conflict) {
      return { allowed: false, reason: `仓位冲突: ${posCheck.details}` };
    }
  }

  // 全部通过 — 不在此处 increment，调用方在订单成功后调用 incrementDailyTrades()
  return { allowed: true };
}

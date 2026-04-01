import type { Command } from 'commander';
import { runSleepMode } from '../templates/sleep-mode.js';
import { runEventMode } from '../templates/event-mode.js';
import { runCopyMode } from '../templates/copy-mode.js';
import { runSleepYield } from '../templates/sleep-yield.js';
import { runAlphaRotator } from '../templates/alpha-rotator.js';
import { runYieldPilot } from '../templates/yield-pilot.js';
import { runBitPilotPro } from '../templates/bitpilot-pro.js';
import { resolveProvider } from '../provider/resolve.js';
import { sendToDaemon, isDaemonReachable } from '../daemon/daemon-client.js';

export function registerRunCommand(parent: Command) {
  const run = parent.command('run');

  run
    .command('sleep-mode')
    .description('启动睡觉模式')
    .option('--symbol <symbol>', '交易对', 'BTCUSDT')
    .option('--trigger-type <type>', '触发类型', 'price_drop')
    .option('--trigger-value <percent>', '触发百分比', '2.5')
    .option('--action <action>', '执行动作', 'buy')
    .option('--amount <usdt>', '金额 (USDT)', '100')
    .option('--order-type <type>', '订单类型', 'market')
    .option('--risk-profile <profile>', '风险档位', 'conservative')
    .option('--max-triggers <n>', '最大触发次数', '1')
    .option('--cooldown <seconds>', '冷却时间 (秒)', '3600')
    .option('--check-position', '检查仓位冲突', true)
    .option('--volatility-guard <percent>', '波动率守护 (%)', '5')
    .option('--duration <seconds>', '运行时长 (秒)', '28800')
    .option('--daemon', '后台运行', false)
    .option('--dry-run', '只记录不执行', false)
    .option('--confirm', '跳过交互确认', false)
    .action(async (opts) => {
      const config = {
        symbol: opts.symbol,
        triggerType: opts.triggerType,
        triggerValue: parseFloat(opts.triggerValue),
        action: opts.action,
        amount: parseFloat(opts.amount),
        orderType: opts.orderType,
        riskProfile: opts.riskProfile,
        maxTriggers: parseInt(opts.maxTriggers),
        cooldown: parseInt(opts.cooldown),
        checkPosition: opts.checkPosition,
        volatilityGuard: parseFloat(opts.volatilityGuard),
        duration: parseInt(opts.duration),
        dryRun: opts.dryRun,
        skipConfirm: opts.confirm,
      };

      if (opts.daemon) {
        await submitToDaemon('sleep-mode', config);
      } else {
        const provider = await resolveProvider();
        await runSleepMode(config, provider);
      }
    });

  run
    .command('event-mode')
    .description('启动事件模式')
    .option('--symbol <symbol>', '交易对', 'BTCUSDT')
    .option('--event-type <type>', '事件类型', 'price_spike')
    .option('--threshold <percent>', '触发阈值 (%)', '3')
    .option('--window <seconds>', '检测窗口 (秒)', '300')
    .option('--action <action>', '动作', 'alert_only')
    .option('--reduce-percent <percent>', '减仓比例 (%)', '20')
    .option('--position-filter <filter>', '仓位过滤', 'all')
    .option('--allowed-actions <actions>', '允许的动作', 'reduce,alert')
    .option('--block-actions <actions>', '禁止的动作', 'open')
    .option('--event-cooldown <seconds>', '事件冷却 (秒)', '7200')
    .option('--allow-ext-execution', '允许扩展事件触发交易', false)
    .option('--daemon', '后台运行', false)
    .option('--dry-run', '只记录不执行', false)
    .option('--confirm', '确认高危操作', false)
    .action(async (opts) => {
      if (opts.action === 'close_position' && !opts.confirm) {
        console.error('close_position 是高危操作，请加 --confirm 确认');
        process.exit(1);
      }

      if (opts.eventType.startsWith('ext:') && !opts.allowExtExecution) {
        if (opts.action !== 'alert_only') {
          console.error('扩展事件 (ext:*) 默认仅允许 alert_only，需要 --allow-ext-execution 开启执行');
          process.exit(1);
        }
      }

      const config = {
        symbol: opts.symbol,
        eventType: opts.eventType,
        threshold: parseFloat(opts.threshold),
        window: parseInt(opts.window),
        action: opts.action,
        reducePercent: parseFloat(opts.reducePercent),
        positionFilter: opts.positionFilter,
        allowedActions: opts.allowedActions,
        blockActions: opts.blockActions,
        eventCooldown: parseInt(opts.eventCooldown),
        allowExtExecution: opts.allowExtExecution,
        dryRun: opts.dryRun,
        skipConfirm: opts.confirm,
      };

      if (opts.daemon) {
        await submitToDaemon('event-mode', config);
      } else {
        const provider = await resolveProvider();
        await runEventMode(config, provider);
      }
    });

  run
    .command('copy-mode')
    .description('启动复制模式（默认 dry-run）')
    .option('--sort-by <method>', '排序方式', 'roi_drawdown_ratio')
    .option('--period <period>', '筛选周期', '30d')
    .option('--min-winrate <percent>', '最低胜率 (%)', '60')
    .option('--max-drawdown <percent>', '最大回撤 (%)', '20')
    .option('--budget <usdt>', '总预算 (USDT)', '500')
    .option('--max-per-trader <usdt>', '单交易员上限 (USDT)', '200')
    .option('--allocation <method>', '分配方式', 'balanced')
    .option('--stop-loss-trigger <n>', '连续亏损停跟次数', '3')
    .option('--max-drawdown-stop <percent>', '回撤停跟 (%)', '15')
    .option('--auto-execute', '自动执行跟单（默认只推荐）', false)
    .action(async (opts) => {
      const provider = await resolveProvider();
      await runCopyMode({
        sortBy: opts.sortBy,
        period: opts.period,
        minWinrate: parseFloat(opts.minWinrate),
        maxDrawdown: parseFloat(opts.maxDrawdown),
        budget: parseFloat(opts.budget),
        maxPerTrader: parseFloat(opts.maxPerTrader),
        allocation: opts.allocation,
        stopLossTrigger: parseInt(opts.stopLossTrigger),
        maxDrawdownStop: parseFloat(opts.maxDrawdownStop),
        autoExecute: opts.autoExecute,
        dryRun: !opts.autoExecute,
      }, provider);
    });
  // ==================== BitPilot 新增模板 ====================

  run
    .command('sleep-yield')
    .description('启动睡后引擎 SleepYield（Delta-Neutral 费率收割）')
    .option('--symbols <symbols>', '交易对（逗号分隔）', 'BTCUSDT')
    .option('--budget <usdt>', '总预算 (USDT)', '1000')
    .option('--min-funding-rate <percent>', '最低费率% (每8h)', '0.001')
    .option('--min-consecutive <n>', '最少连续正费率期数', '3')
    .option('--max-spread <percent>', '最大买卖价差%', '0.05')
    .option('--take-profit <percent>', '累计收益止盈%', '2')
    .option('--max-hold-days <days>', '最大持仓天数', '30')
    .option('--negative-rate-exit <n>', '连续负费率退出期数', '2')
    .option('--basis-divergence <percent>', '基差偏移退出%', '3')
    .option('--idle-to-earn', '闲置资金转 Earn', true)
    .option('--risk-profile <profile>', '风险档位', 'conservative')
    .option('--daemon', '后台运行', false)
    .option('--dry-run', '只记录不执行', false)
    .option('--confirm', '跳过交互确认', false)
    .action(async (opts) => {
      const config = {
        symbols: opts.symbols.split(','),
        budget: parseFloat(opts.budget),
        minFundingRate: parseFloat(opts.minFundingRate),
        minConsecutive: parseInt(opts.minConsecutive),
        maxSpread: parseFloat(opts.maxSpread),
        takeProfit: parseFloat(opts.takeProfit),
        maxHoldDays: parseInt(opts.maxHoldDays),
        negativeRateExit: parseInt(opts.negativeRateExit),
        basisDivergence: parseFloat(opts.basisDivergence),
        idleToEarn: opts.idleToEarn,
        riskProfile: opts.riskProfile,
        dryRun: opts.dryRun,
        skipConfirm: opts.confirm,
      };

      if (opts.daemon) {
        await submitToDaemon('sleep-yield', config);
      } else {
        const provider = await resolveProvider();
        await runSleepYield(config, provider);
      }
    });

  run
    .command('alpha-rotator')
    .description('启动强势雷达 AlphaRotator（动量轮动）')
    .option('--symbols <symbols>', '币池（逗号分隔）', 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,AVAXUSDT')
    .option('--top-n <n>', '持有 Top N', '3')
    .option('--budget <usdt>', '总预算 (USDT)', '3000')
    .option('--rebalance-days <days>', '再平衡周期（天）', '30')
    .option('--single-stop-loss <percent>', '单币止损%', '15')
    .option('--fear-threshold <n>', '恐惧避险阈值', '20')
    .option('--fear-recovery <n>', '恢复阈值', '30')
    .option('--cooldown-days <days>', '止损冷却天数', '60')
    .option('--idle-to-earn', '避险时转 Earn', true)
    .option('--risk-profile <profile>', '风险档位', 'balanced')
    .option('--daemon', '后台运行', false)
    .option('--dry-run', '只记录不执行', false)
    .option('--confirm', '跳过交互确认', false)
    .action(async (opts) => {
      const config = {
        symbols: opts.symbols.split(','),
        topN: parseInt(opts.topN),
        budget: parseFloat(opts.budget),
        rebalanceDays: parseInt(opts.rebalanceDays),
        singleStopLoss: parseFloat(opts.singleStopLoss),
        fearThreshold: parseInt(opts.fearThreshold),
        fearRecovery: parseInt(opts.fearRecovery),
        cooldownDays: parseInt(opts.cooldownDays),
        idleToEarn: opts.idleToEarn,
        riskProfile: opts.riskProfile,
        dryRun: opts.dryRun,
        skipConfirm: opts.confirm,
      };

      if (opts.daemon) {
        await submitToDaemon('alpha-rotator', config);
      } else {
        const provider = await resolveProvider();
        await runAlphaRotator(config, provider);
      }
    });

  run
    .command('yield-pilot')
    .description('启动收益导航 YieldPilot（Earn vs 费率自动路由）')
    .option('--budget <usdt>', '总预算 (USDT)', '10000')
    .option('--switch-threshold <percent>', '切换收益差阈值%', '5')
    .option('--min-hold-hours <hours>', '最小持仓小时', '72')
    .option('--check-interval <hours>', '检查间隔小时', '8')
    .option('--symbol <symbol>', 'Delta-Neutral 标的', 'BTCUSDT')
    .option('--idle-to-earn', '闲置时转 Earn', true)
    .option('--risk-profile <profile>', '风险档位', 'conservative')
    .option('--daemon', '后台运行', false)
    .option('--dry-run', '只记录不执行', false)
    .option('--confirm', '跳过交互确认', false)
    .action(async (opts) => {
      const config = {
        budget: parseFloat(opts.budget),
        switchThreshold: parseFloat(opts.switchThreshold),
        minHoldHours: parseInt(opts.minHoldHours),
        checkIntervalHours: parseInt(opts.checkInterval),
        symbol: opts.symbol,
        idleToEarn: opts.idleToEarn,
        riskProfile: opts.riskProfile,
        dryRun: opts.dryRun,
        skipConfirm: opts.confirm,
      };

      if (opts.daemon) {
        await submitToDaemon('yield-pilot', config);
      } else {
        const provider = await resolveProvider();
        await runYieldPilot(config, provider);
      }
    });

  run
    .command('bitpilot-pro')
    .description('启动全自动驾舱 BitPilot Pro（三引擎协同）')
    .option('--budget <usdt>', '总预算 (USDT)', '10000')
    .option('--alloc-sleep-yield <percent>', '稳健仓占比%', '60')
    .option('--alloc-alpha-rotator <percent>', '增长仓占比%', '30')
    .option('--alloc-reserve <percent>', '储备仓占比%', '10')
    .option('--fear-threshold <n>', '全局避险阈值', '15')
    .option('--fear-recovery <n>', '恢复阈值', '25')
    .option('--max-drawdown <percent>', '最大回撤%', '8')
    .option('--rebalance-check <hours>', '一致性检查间隔小时', '4')
    .option('--sleep-yield-symbol <symbol>', '稳健仓标的', 'BTCUSDT')
    .option('--rotator-symbols <symbols>', '增长仓币池', 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,AVAXUSDT')
    .option('--rotator-top-n <n>', '增长仓 Top N', '3')
    .option('--risk-profile <profile>', '风险档位', 'balanced')
    .option('--daemon', '后台运行', false)
    .option('--dry-run', '只记录不执行', false)
    .option('--confirm', '跳过交互确认', false)
    .action(async (opts) => {
      const config = {
        budget: parseFloat(opts.budget),
        allocSleepYield: parseFloat(opts.allocSleepYield),
        allocAlphaRotator: parseFloat(opts.allocAlphaRotator),
        allocReserve: parseFloat(opts.allocReserve),
        fearThreshold: parseInt(opts.fearThreshold),
        fearRecovery: parseInt(opts.fearRecovery),
        maxDrawdown: parseFloat(opts.maxDrawdown),
        rebalanceCheckHours: parseInt(opts.rebalanceCheck),
        sleepYieldSymbol: opts.sleepYieldSymbol,
        rotatorSymbols: opts.rotatorSymbols.split(','),
        rotatorTopN: parseInt(opts.rotatorTopN),
        riskProfile: opts.riskProfile,
        dryRun: opts.dryRun,
        skipConfirm: opts.confirm,
      };

      if (opts.daemon) {
        await submitToDaemon('bitpilot-pro', config);
      } else {
        const provider = await resolveProvider();
        await runBitPilotPro(config, provider);
      }
    });
}

/** 提交任务到守护进程 */
async function submitToDaemon(template: string, config: Record<string, unknown>): Promise<void> {
  if (!(await isDaemonReachable())) {
    console.error('守护进程未运行。请先执行: bgtask daemon start');
    process.exit(1);
  }

  const res = await sendToDaemon({ action: 'startTask', template, config });
  if (res.success) {
    console.log(JSON.stringify(res.data, null, 2));
  } else {
    console.error(`提交失败: ${res.error}`);
    process.exit(1);
  }
}

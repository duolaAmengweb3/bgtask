import { Command } from 'commander';
import { DaemonManager } from './daemon/daemon-manager.js';
import { registerDaemonCommand } from './commands/daemon.js';
import { registerRunCommand } from './commands/run.js';
import { registerStopCommand } from './commands/stop.js';
import { registerStatusCommand } from './commands/status.js';
import { registerListCommand } from './commands/list.js';
import { registerLogsCommand } from './commands/logs.js';
import { registerCheckCommand } from './commands/check.js';
import { sendToDaemon, isDaemonReachable } from './daemon/daemon-client.js';
import { startDashboardLoop, type DashboardState } from './dashboard/terminal-ui.js';
import { createNotifier } from './notify/notifier.js';
import { loadAppConfig, saveAppConfig } from './daemon/task-store.js';

const program = new Command();
const daemon = new DaemonManager();

program
  .name('bgtask')
  .description('BitPilot — AI 自动驾驶你的加密资产')
  .version('2.0.0');

registerDaemonCommand(program, daemon);
registerRunCommand(program);
registerStopCommand(program, daemon);
registerStatusCommand(program, daemon);
registerListCommand(program, daemon);
registerLogsCommand(program, daemon);
registerCheckCommand(program);

// ==================== BitPilot 新增命令 ====================

program
  .command('dashboard')
  .description('实时状态面板')
  .option('--once', '仅输出一次（适合截图）', false)
  .action(async (opts) => {
    const getState = async (): Promise<DashboardState> => {
      let tasks: any[] = [];
      if (await isDaemonReachable()) {
        const res = await sendToDaemon({ action: 'listTasks' });
        if (res.success && res.data) {
          tasks = Array.isArray(res.data) ? res.data : (res.data as any).tasks || [];
        }
      }

      const engines: { name: string; state: 'running' | 'shelter' | 'idle'; profit: string; action: string }[] = [
        { name: '睡后引擎', state: 'idle', profit: '0', action: '未启动' },
        { name: '强势雷达', state: 'idle', profit: '0', action: '未启动' },
        { name: '储备仓', state: 'idle', profit: '0', action: '未启动' },
      ];

      for (const task of tasks) {
        const stat = task.lastStat || {};
        if (task.template === 'sleep-yield' || stat.template === 'sleep-yield') {
          engines[0] = {
            name: '睡后引擎',
            state: task.status === 'running' ? 'running' : 'idle',
            profit: stat.totalFundingIncome || '0',
            action: stat.symbol ? `${stat.symbol} 费率收割` : '运行中',
          };
        } else if (task.template === 'alpha-rotator' || stat.template === 'alpha-rotator') {
          engines[1] = {
            name: '强势雷达',
            state: stat.status === 'shelter' ? 'shelter' : task.status === 'running' ? 'running' : 'idle',
            profit: '0',
            action: stat.holdings ? `持有 ${stat.holdings.map((h: any) => h.symbol?.replace('USDT', '')).join('/')}` : '运行中',
          };
        } else if (task.template === 'bitpilot-pro' || stat.template === 'bitpilot-pro') {
          // BitPilot Pro 包含所有引擎状态
          if (stat.engines) {
            for (let i = 0; i < stat.engines.length && i < engines.length; i++) {
              engines[i] = stat.engines[i];
            }
          }
        }
      }

      const runningCount = tasks.filter((t: any) => t.status === 'running').length;
      const startTime = tasks.reduce((min: number, t: any) => {
        const st = t.startedAt || Date.now();
        return st < min ? st : min;
      }, Date.now());
      const uptimeMs = Date.now() - startTime;
      const hours = Math.floor(uptimeMs / 3600000);
      const mins = Math.floor((uptimeMs % 3600000) / 60000);

      return {
        isRunning: runningCount > 0,
        uptime: `${hours}h${mins}m`,
        totalProfit: 0,
        totalProfitPercent: '0.00',
        todayProfit: 0,
        maxDrawdown: '0.0',
        engines,
        recentEvents: [],
        profitHistory: [],
      };
    };

    if (opts.once) {
      const state = await getState();
      const { renderDashboard } = await import('./dashboard/terminal-ui.js');
      console.log(renderDashboard(state));
    } else {
      startDashboardLoop(getState);
    }
  });

program
  .command('notify')
  .description('通知管理')
  .argument('<action>', 'test / set')
  .argument('[key]', '配置键 (如 telegram.botToken)')
  .argument('[value]', '配置值')
  .action(async (action, key, value) => {
    if (action === 'test') {
      const notifier = createNotifier();
      await notifier.send('bitpilot-pro', 'info', {
        message: '🎉 通知测试成功！BitPilot 已连接。',
      });
      console.log('通知已发送，请检查你的 Telegram / Webhook');
    } else if (action === 'set' && key && value) {
      const config = loadAppConfig();
      if (key === 'telegram.botToken') {
        config.notifications.telegram.botToken = value;
      } else if (key === 'telegram.chatId') {
        config.notifications.telegram.chatId = value;
      } else if (key === 'webhook') {
        config.notifications.webhook = value;
      } else {
        console.error(`未知配置: ${key}`);
        return;
      }
      saveAppConfig(config);
      console.log(`已设置 ${key}`);
    } else {
      console.log('用法:');
      console.log('  bgtask notify test                              — 测试通知');
      console.log('  bgtask notify set telegram.botToken <token>     — 设置 Telegram Bot Token');
      console.log('  bgtask notify set telegram.chatId <chatId>      — 设置 Telegram Chat ID');
      console.log('  bgtask notify set webhook <url>                 — 设置 Webhook URL');
    }
  });

program.parse();

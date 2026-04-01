import type { Command } from 'commander';
import type { DaemonManager } from '../daemon/daemon-manager.js';

export function registerLogsCommand(parent: Command, daemon: DaemonManager) {
  parent
    .command('logs <taskId>')
    .description('查看任务日志')
    .option('-n <lines>', '行数', '50')
    .option('-f', '实时跟踪', false)
    .action(async (taskId, opts) => {
      if (opts.f) {
        const { spawn } = await import('node:child_process');
        const { join } = await import('node:path');
        const { homedir } = await import('node:os');
        const logFile = join(homedir(), '.bgtask', 'logs', `${taskId}.log`);
        spawn('tail', ['-f', logFile], { stdio: 'inherit' });
      } else {
        console.log(daemon.getTaskLogs(taskId, parseInt(opts.n)));
      }
    });
}

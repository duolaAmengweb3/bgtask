import type { Command } from 'commander';
import { sendToDaemon, isDaemonReachable } from '../daemon/daemon-client.js';
import { DaemonManager } from '../daemon/daemon-manager.js';

export function registerStatusCommand(parent: Command, daemon: DaemonManager) {
  parent
    .command('status [taskId]')
    .description('查看任务状态')
    .option('--json', '输出 JSON 格式', false)
    .action(async (taskId, opts) => {
      // 优先通过 daemon 获取实时状态
      const reachable = await isDaemonReachable();

      if (taskId) {
        if (reachable) {
          const res = await sendToDaemon({ action: 'getStatus', taskId });
          if (!res.success) { console.error(res.error); process.exit(1); }
          console.log(JSON.stringify(res.data, null, 2));
        } else {
          const status = opts.json
            ? daemon.getTaskStatus(taskId)
            : daemon.getTask(taskId);
          if (!status) { console.error('任务不存在'); process.exit(1); }
          console.log(JSON.stringify(status, null, 2));
        }
      } else {
        if (reachable) {
          const res = await sendToDaemon({ action: 'listTasks' });
          if (res.success) {
            const tasks = res.data as any[];
            if (opts.json) {
              console.log(JSON.stringify(tasks, null, 2));
            } else {
              if (tasks.length === 0) { console.log('暂无任务'); return; }
              for (const t of tasks) {
                console.log(`[${t.status}] ${t.id} — ${t.template} — ${t.uptime_seconds}s`);
              }
            }
          }
        } else {
          const tasks = daemon.listTasks();
          if (opts.json) {
            console.log(JSON.stringify(tasks.map(t => daemon.getTaskStatus(t.id)), null, 2));
          } else {
            if (tasks.length === 0) { console.log('暂无任务'); return; }
            for (const t of tasks) {
              const runtime = Math.round((Date.now() - t.startTime) / 60000);
              console.log(`[${t.status}] ${t.id} — ${t.template} — ${runtime}m`);
            }
          }
        }
      }
    });
}

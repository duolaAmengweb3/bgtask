import type { Command } from 'commander';
import { sendToDaemon, isDaemonReachable } from '../daemon/daemon-client.js';
import { DaemonManager } from '../daemon/daemon-manager.js';

export function registerListCommand(parent: Command, daemon: DaemonManager) {
  parent
    .command('list')
    .description('列出所有任务')
    .option('--json', '输出 JSON 格式', false)
    .action(async (opts) => {
      // 优先通过 daemon socket 获取实时状态（与 status/stop 一致）
      const reachable = await isDaemonReachable();

      if (reachable) {
        const res = await sendToDaemon({ action: 'listTasks' });
        if (res.success) {
          const tasks = res.data as any[];
          if (opts.json) {
            console.log(JSON.stringify(tasks, null, 2));
          } else {
            if (tasks.length === 0) { console.log('暂无任务'); return; }
            for (const t of tasks) {
              console.log(`[${t.status}] ${t.id} — ${t.template} — ${t.uptime_seconds ?? 0}s`);
            }
          }
        } else {
          console.error(`获取任务列表失败: ${res.error}`);
        }
      } else {
        // 降级：daemon 不可达时直接读本地文件
        const tasks = daemon.listTasks();
        if (opts.json) {
          console.log(JSON.stringify(tasks.map(t => daemon.getTaskStatus(t.id)), null, 2));
        } else {
          if (tasks.length === 0) { console.log('暂无任务'); return; }
          for (const t of tasks) console.log(`[${t.status}] ${t.id} — ${t.template}`);
        }
      }
    });
}

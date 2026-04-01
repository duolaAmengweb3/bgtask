import type { Command } from 'commander';
import { sendToDaemon, isDaemonReachable } from '../daemon/daemon-client.js';
import { DaemonManager } from '../daemon/daemon-manager.js';

export function registerStopCommand(parent: Command, daemon: DaemonManager) {
  parent
    .command('stop <taskId>')
    .description('停止任务')
    .action(async (taskId) => {
      // 优先通过 daemon socket 停止
      if (await isDaemonReachable()) {
        const res = await sendToDaemon({ action: 'stopTask', taskId });
        console.log(res.success ? '任务已停止' : `停止失败: ${res.error}`);
      } else {
        // 降级：直接操作
        const ok = daemon.stopTask(taskId);
        console.log(ok ? '任务已停止' : '停止失败（任务可能已结束）');
      }
    });
}

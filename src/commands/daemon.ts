import { fork } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import { DaemonManager } from '../daemon/daemon-manager.js';
import { sendToDaemon, isDaemonReachable } from '../daemon/daemon-client.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
// tsup 打包后 cli.js 在 dist/ 目录下，daemon-process.js 也在 dist/daemon/ 下
// __dirname 在打包环境中解析为 dist/ 的父目录或 dist/ 本身
// 使用 join(__dirname, 'daemon', 'daemon-process.js') 更可靠
import { existsSync } from 'node:fs';
const candidate1 = join(__dirname, '..', 'daemon', 'daemon-process.js');
const candidate2 = join(__dirname, 'daemon', 'daemon-process.js');
const DAEMON_PROCESS_PATH = existsSync(candidate1) ? candidate1 : candidate2;

export function registerDaemonCommand(parent: Command, daemon: DaemonManager) {
  const cmd = parent.command('daemon');

  cmd
    .command('start')
    .description('启动主守护进程')
    .action(async () => {
      if (daemon.isDaemonRunning()) {
        console.error('守护进程已在运行中');
        process.exit(1);
      }

      // fork 出真正的常驻 daemon 进程
      const child = fork(DAEMON_PROCESS_PATH, [], {
        detached: true,
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      });

      // 等待 daemon 启动成功
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('守护进程启动超时'));
        }, 5000);

        child.on('message', (msg: any) => {
          if (msg.type === 'started') {
            clearTimeout(timeout);
            console.log(`守护进程已启动 (PID: ${msg.pid})`);
            resolve();
          }
        });

        child.on('error', (err) => {
          clearTimeout(timeout);
          reject(err);
        });

        child.on('exit', (code) => {
          clearTimeout(timeout);
          if (code !== 0) reject(new Error(`守护进程启动失败，退出码 ${code}`));
        });
      });

      child.unref();
      child.disconnect();
    });

  cmd
    .command('stop')
    .description('停止主守护进程和所有任务')
    .action(async () => {
      if (!(await isDaemonReachable())) {
        // 降级：直接 kill PID
        const pid = daemon.getDaemonPid();
        if (pid) {
          try { process.kill(pid, 'SIGTERM'); } catch {}
          daemon.releaseLock();
          console.log('守护进程已停止');
        } else {
          console.log('守护进程未运行');
        }
        return;
      }

      const res = await sendToDaemon({ action: 'shutdown' });
      console.log(res.data);
    });

  cmd
    .command('restart')
    .description('重启主守护进程（自动恢复任务）')
    .action(async () => {
      // 把运行中的任务标记为 restarting（不是 stopped）
      const tasks = daemon.listTasks();
      for (const t of tasks) {
        if (t.status === 'running') {
          daemon.markForRestart(t.id);
        }
      }

      // 停掉 daemon
      if (await isDaemonReachable()) {
        await sendToDaemon({ action: 'shutdown' });
      } else {
        const pid = daemon.getDaemonPid();
        if (pid) try { process.kill(pid, 'SIGTERM'); } catch {}
      }
      daemon.releaseLock();

      // 等待旧进程退出
      await new Promise(r => setTimeout(r, 1000));

      // 启动新 daemon（会自动 recoverTasks 恢复 restarting 状态的任务）
      const child = fork(DAEMON_PROCESS_PATH, [], {
        detached: true,
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      });

      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('重启超时')), 5000);
        child.on('message', (msg: any) => {
          if (msg.type === 'started') {
            clearTimeout(timeout);
            console.log(`守护进程已重启 (PID: ${msg.pid})`);
            resolve();
          }
        });
        child.on('error', (err) => { clearTimeout(timeout); reject(err); });
        child.on('exit', (code) => {
          clearTimeout(timeout);
          if (code !== 0) reject(new Error(`重启失败，退出码 ${code}`));
        });
      });

      child.unref();
      child.disconnect();
    });

  cmd
    .command('status')
    .description('主守护进程状态')
    .action(async () => {
      const running = daemon.isDaemonRunning();
      const reachable = await isDaemonReachable();
      console.log(`守护进程: ${running ? '运行中' : '未运行'} (socket: ${reachable ? '可达' : '不可达'})`);

      if (reachable) {
        const res = await sendToDaemon({ action: 'listTasks' });
        if (res.success && Array.isArray(res.data)) {
          const tasks = res.data as any[];
          const active = tasks.filter(t => t.status === 'running').length;
          console.log(`运行中的任务: ${active}/${tasks.length}`);
        }
      }
    });
}

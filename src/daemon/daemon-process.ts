/**
 * 守护进程主入口 — 真正的常驻进程。
 *
 * 由 `bgtask daemon start` 通过 fork() 启动为 detached 子进程。
 * 职责：
 * 1. 获取锁文件
 * 2. 恢复之前中断的任务
 * 3. 监听 Unix socket 接受 CLI 命令
 * 4. 持有所有 worker 子进程引用，处理崩溃重试
 */
import * as net from 'node:net';
import { existsSync, unlinkSync } from 'node:fs';
import { DaemonManager, SOCK_PATH } from './daemon-manager.js';
import type { DaemonRequest, DaemonResponse } from './ipc-messages.js';

const daemon = new DaemonManager();

// 1. 获取锁
if (!daemon.acquireLock()) {
  console.error('守护进程已在运行中');
  process.exit(1);
}

// 2. 恢复任务
const recovered = daemon.recoverTasks();
if (recovered > 0) {
  console.log(`恢复了 ${recovered} 个之前中断的任务`);
}

// 3. 清理残留 socket
if (existsSync(SOCK_PATH)) {
  unlinkSync(SOCK_PATH);
}

// 4. 创建 Unix socket 服务器
const server = net.createServer((conn) => {
  let buffer = '';

  conn.on('data', (chunk) => {
    buffer += chunk.toString();

    // 按换行分割（每条消息一行 JSON）
    const lines = buffer.split('\n');
    buffer = lines.pop()!; // 最后一段可能不完整

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const req: DaemonRequest = JSON.parse(line);
        const res = handleRequest(req);
        conn.write(JSON.stringify(res) + '\n');
      } catch (err) {
        const res: DaemonResponse = {
          success: false,
          error: err instanceof Error ? err.message : String(err),
        };
        conn.write(JSON.stringify(res) + '\n');
      }
    }
  });
});

server.listen(SOCK_PATH, () => {
  console.log(`守护进程已启动 (PID: ${process.pid})`);
  // 通知父进程启动成功
  process.send?.({ type: 'started', pid: process.pid });
});

server.on('error', (err) => {
  console.error('Socket 服务器错误:', err);
  cleanup();
  process.exit(1);
});

// 5. 请求处理
function handleRequest(req: DaemonRequest): DaemonResponse {
  switch (req.action) {
    case 'startTask': {
      const taskId = daemon.startTask(req.template, req.config);
      return {
        success: true,
        data: {
          taskId,
          status: 'started',
          commands: {
            status: `bgtask status ${taskId} --json`,
            logs: `bgtask logs ${taskId}`,
            stop: `bgtask stop ${taskId}`,
          },
        },
      };
    }
    case 'stopTask': {
      const ok = daemon.stopTask(req.taskId);
      return { success: ok, data: ok ? '任务已停止' : '停止失败' };
    }
    case 'listTasks': {
      const tasks = daemon.listTasks();
      return {
        success: true,
        data: tasks.map(t => daemon.getTaskStatus(t.id)),
      };
    }
    case 'getStatus': {
      const status = daemon.getTaskStatus(req.taskId);
      if (!status) return { success: false, error: '任务不存在' };
      return { success: true, data: status };
    }
    case 'shutdown': {
      const stopped = daemon.stopAllTasks();
      cleanup();
      // 延迟退出，确保响应发送出去
      setTimeout(() => process.exit(0), 200);
      return { success: true, data: `已停止 ${stopped} 个任务，守护进程即将退出` };
    }
    default:
      return { success: false, error: '未知命令' };
  }
}

// 6. 优雅关闭
function cleanup() {
  server.close();
  daemon.releaseLock();
}

process.on('SIGTERM', () => {
  console.log('收到 SIGTERM，正在关闭...');
  daemon.stopAllTasks();
  cleanup();
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('收到 SIGINT，正在关闭...');
  daemon.stopAllTasks();
  cleanup();
  process.exit(0);
});

// 7. 心跳保活（防止事件循环退出）
setInterval(() => {
  // 心跳：检查 worker 存活状态
}, 30_000);

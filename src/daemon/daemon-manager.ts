import { fork, type ChildProcess } from 'node:child_process';
import {
  existsSync, mkdirSync, readFileSync,
  writeFileSync, unlinkSync, readdirSync,
  createWriteStream,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import type { WorkerMessage } from './ipc-messages.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// tsup 打包后路径可能变化，兼容两种情况
const _candidate1 = join(__dirname, '..', 'templates', 'worker.js');
const _candidate2 = join(__dirname, 'templates', 'worker.js');
const WORKER_PATH = existsSync(_candidate1) ? _candidate1 : _candidate2;

export const TASK_DIR = join(homedir(), '.bgtask');
export const TASKS_DIR = join(TASK_DIR, 'tasks');
export const LOG_DIR = join(TASK_DIR, 'logs');
export const LOCK_FILE = join(TASK_DIR, 'daemon.lock');
export const SOCK_PATH = join(TASK_DIR, 'daemon.sock');

export interface TaskInfo {
  id: string;
  template: string;
  config: Record<string, unknown>;
  pid: number;
  startTime: number;
  endTime: number | null;
  status: 'running' | 'stopped' | 'completed' | 'failed' | 'restarting';
  restartCount: number;
  maxRestarts: number;
  lastError: string | null;
  stats: {
    totalTriggers: number;
    executedOrders: number;
    skippedByStrategy: number;
  };
}

/**
 * 守护进程管理器。
 * 在 daemon-process 中以常驻模式运行时，workers Map 持有所有子进程引用，
 * child.on('exit') 能正常触发崩溃恢复。
 */
export class DaemonManager {
  /** 活跃子进程映射（仅在 daemon-process 中有效） */
  private workers = new Map<string, ChildProcess>();
  /** 统计写盘去抖计时器 */
  private statFlushTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor() {
    mkdirSync(TASKS_DIR, { recursive: true });
    mkdirSync(LOG_DIR, { recursive: true });
  }

  // ==================== 锁文件 ====================

  acquireLock(): boolean {
    if (existsSync(LOCK_FILE)) {
      const lockPid = parseInt(readFileSync(LOCK_FILE, 'utf-8').trim());
      if (this.isProcessAlive(lockPid)) return false;
      unlinkSync(LOCK_FILE);
    }
    writeFileSync(LOCK_FILE, String(process.pid));
    return true;
  }

  releaseLock(): void {
    if (existsSync(LOCK_FILE)) unlinkSync(LOCK_FILE);
    if (existsSync(SOCK_PATH)) unlinkSync(SOCK_PATH);
  }

  isDaemonRunning(): boolean {
    if (!existsSync(LOCK_FILE)) return false;
    const pid = parseInt(readFileSync(LOCK_FILE, 'utf-8').trim());
    return this.isProcessAlive(pid);
  }

  getDaemonPid(): number | null {
    if (!existsSync(LOCK_FILE)) return null;
    return parseInt(readFileSync(LOCK_FILE, 'utf-8').trim());
  }

  // ==================== 任务启动（daemon 内部调用） ====================

  startTask(template: string, config: Record<string, unknown>): string {
    const taskId = `${template}-${Date.now().toString(36)}`;
    const logFile = join(LOG_DIR, `${taskId}.log`);
    const child = fork(
      WORKER_PATH,
      ['--template', template, '--config', JSON.stringify(config)],
      {
        // 不 detach、不 unref — daemon 进程持有引用
        // Node 22+ 不允许直接传 WriteStream，改用 pipe
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      }
    );

    // 将子进程输出 pipe 到日志文件
    const logStream = createWriteStream(logFile, { flags: 'a' });
    child.stdout?.pipe(logStream);
    child.stderr?.pipe(logStream);

    // 保持子进程引用
    this.workers.set(taskId, child);

    const taskInfo: TaskInfo = {
      id: taskId,
      template,
      config,
      pid: child.pid!,
      startTime: Date.now(),
      endTime: null,
      status: 'running',
      restartCount: 0,
      maxRestarts: 3,
      lastError: null,
      stats: { totalTriggers: 0, executedOrders: 0, skippedByStrategy: 0 },
    };

    // 监听 IPC 统计消息
    child.on('message', (msg: WorkerMessage) => {
      this.handleWorkerMessage(taskId, msg);
    });

    // 监听退出，处理崩溃重试
    child.on('exit', (code) => {
      this.workers.delete(taskId);
      this.handleTaskExit(taskId, code);
    });

    this.saveTask(taskInfo);
    return taskId;
  }

  // ==================== IPC 统计更新（去抖写盘） ====================

  private handleWorkerMessage(taskId: string, msg: WorkerMessage): void {
    if (msg.type === 'stat') {
      const info = this.getTask(taskId);
      if (!info) return;

      switch (msg.event) {
        case 'trigger':
          info.stats.totalTriggers++;
          break;
        case 'order_executed':
          info.stats.executedOrders++;
          break;
        case 'skipped_by_strategy':
          info.stats.skippedByStrategy++;
          break;
      }

      // 去抖：5 秒内多次更新合并一次写盘
      if (!this.statFlushTimers.has(taskId)) {
        this.statFlushTimers.set(taskId, setTimeout(() => {
          this.statFlushTimers.delete(taskId);
          this.saveTask(info);
        }, 5000));
      }
    } else if (msg.type === 'error') {
      const info = this.getTask(taskId);
      if (info) {
        info.lastError = msg.message;
        this.saveTask(info);
      }
    }
  }

  // ==================== 崩溃恢复 ====================

  private handleTaskExit(taskId: string, exitCode: number | null): void {
    const info = this.getTask(taskId);
    if (!info) return;

    // 如果任务已被主动停止，不再自动重启
    if (info.status === 'stopped') {
      info.endTime = Date.now();
      this.saveTask(info);
      return;
    }

    // 如果任务标记为重启中，由 recoverTasks 处理，此处不再自动重启
    if (info.status === 'restarting') {
      this.saveTask(info);
      return;
    }

    if (exitCode === 0) {
      info.status = 'completed';
      info.endTime = Date.now();
      this.saveTask(info);
      return;
    }

    if (info.restartCount < info.maxRestarts) {
      info.restartCount++;
      info.lastError = `进程退出码 ${exitCode}，第 ${info.restartCount} 次重试`;
      info.status = 'running';
      this.saveTask(info);

      const delay = 2000 * Math.pow(2, info.restartCount - 1);
      setTimeout(() => this.respawnWorker(taskId, info), delay);
    } else {
      info.status = 'failed';
      info.endTime = Date.now();
      info.lastError = `重试 ${info.maxRestarts} 次后仍然失败`;
      this.saveTask(info);
    }
  }

  private respawnWorker(taskId: string, info: TaskInfo): void {
    const logFile = join(LOG_DIR, `${taskId}.log`);

    const child = fork(
      WORKER_PATH,
      ['--template', info.template, '--config', JSON.stringify(info.config)],
      { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }
    );

    const logStream = createWriteStream(logFile, { flags: 'a' });
    child.stdout?.pipe(logStream);
    child.stderr?.pipe(logStream);

    this.workers.set(taskId, child);
    info.pid = child.pid!;
    info.status = 'running';
    this.saveTask(info);

    child.on('message', (msg: WorkerMessage) => {
      this.handleWorkerMessage(taskId, msg);
    });
    child.on('exit', (code) => {
      this.workers.delete(taskId);
      this.handleTaskExit(taskId, code);
    });
  }

  // ==================== 重启后恢复（Issue #2 修复） ====================

  recoverTasks(): number {
    let recovered = 0;
    const tasks = this.listTasks();

    for (const task of tasks) {
      // 恢复 running 或 restarting 状态的任务
      if ((task.status === 'running' || task.status === 'restarting') &&
          !this.isProcessAlive(task.pid)) {
        if (task.restartCount < task.maxRestarts) {
          task.restartCount++;
          task.lastError = '守护进程重启后恢复';
          this.respawnWorker(task.id, task);
          recovered++;
        } else {
          task.status = 'failed';
          task.lastError = '守护进程重启时已超过最大重试次数';
          this.saveTask(task);
        }
      }
    }
    return recovered;
  }

  // ==================== 停止任务 ====================

  stopTask(taskId: string): boolean {
    const info = this.getTask(taskId);
    if (!info) return false;

    // 先尝试通过子进程引用发送 SIGTERM
    const child = this.workers.get(taskId);
    if (child) {
      child.kill('SIGTERM');
      this.workers.delete(taskId);
    } else {
      try { process.kill(info.pid, 'SIGTERM'); } catch {}
    }

    info.status = 'stopped';
    info.endTime = Date.now();
    this.saveTask(info);
    return true;
  }

  /** 为 restart 准备：标记任务为 restarting 并停掉进程 */
  markForRestart(taskId: string): void {
    const info = this.getTask(taskId);
    if (!info) return;

    const child = this.workers.get(taskId);
    if (child) {
      child.kill('SIGTERM');
      this.workers.delete(taskId);
    } else {
      try { process.kill(info.pid, 'SIGTERM'); } catch {}
    }

    info.status = 'restarting';
    info.restartCount = 0; // 有意重启，重置计数
    this.saveTask(info);
  }

  /** 停止所有任务 */
  stopAllTasks(): number {
    let stopped = 0;
    for (const task of this.listTasks()) {
      if (task.status === 'running') {
        this.stopTask(task.id);
        stopped++;
      }
    }
    return stopped;
  }

  // ==================== 查询 ====================

  getTask(taskId: string): TaskInfo | null {
    const filePath = join(TASKS_DIR, `${taskId}.json`);
    if (!existsSync(filePath)) return null;
    return JSON.parse(readFileSync(filePath, 'utf-8'));
  }

  getTaskStatus(taskId: string): object | null {
    const info = this.getTask(taskId);
    if (!info) return null;

    // 如果 daemon 内调用，通过 workers Map 判断存活
    if (info.status === 'running') {
      const alive = this.workers.has(taskId) || this.isProcessAlive(info.pid);
      if (!alive) info.status = 'stopped';
    }

    return {
      id: info.id,
      status: info.status,
      uptime_seconds: info.status === 'running'
        ? Math.round((Date.now() - info.startTime) / 1000)
        : 0,
      template: info.template,
      triggers_fired: info.stats.totalTriggers,
      orders_executed: info.stats.executedOrders,
      skipped_by_strategy: info.stats.skippedByStrategy,
      restart_count: info.restartCount,
      last_error: info.lastError,
    };
  }

  listTasks(): TaskInfo[] {
    if (!existsSync(TASKS_DIR)) return [];
    return readdirSync(TASKS_DIR)
      .filter(f => f.endsWith('.json'))
      .map(f => this.getTask(f.replace('.json', '')))
      .filter((t): t is TaskInfo => t !== null);
  }

  getTaskLogs(taskId: string, lines = 50): string {
    const logFile = join(LOG_DIR, `${taskId}.log`);
    if (!existsSync(logFile)) return '暂无日志';
    const content = readFileSync(logFile, 'utf-8');
    const allLines = content.split('\n');
    return allLines.slice(-lines).join('\n');
  }

  // ==================== 工具方法 ====================

  private isProcessAlive(pid: number): boolean {
    try { process.kill(pid, 0); return true; }
    catch { return false; }
  }

  saveTask(info: TaskInfo): void {
    writeFileSync(
      join(TASKS_DIR, `${info.id}.json`),
      JSON.stringify(info, null, 2)
    );
  }
}

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// 为了测试，我们直接测试 DaemonManager 的非进程相关功能
import { DaemonManager } from '../../src/daemon/daemon-manager.js';

describe('DaemonManager', () => {
  let daemon: DaemonManager;

  beforeEach(() => {
    daemon = new DaemonManager();
  });

  it('可以实例化', () => {
    expect(daemon).toBeDefined();
  });

  it('listTasks 返回数组', () => {
    const tasks = daemon.listTasks();
    expect(Array.isArray(tasks)).toBe(true);
  });

  it('getTask 不存在时返回 null', () => {
    const task = daemon.getTask('nonexistent-task-id');
    expect(task).toBeNull();
  });

  it('getTaskStatus 不存在时返回 null', () => {
    const status = daemon.getTaskStatus('nonexistent-task-id');
    expect(status).toBeNull();
  });

  it('getTaskLogs 不存在时返回提示', () => {
    const logs = daemon.getTaskLogs('nonexistent-task-id');
    expect(logs).toBe('暂无日志');
  });

  it('stopTask 不存在时返回 false', () => {
    const result = daemon.stopTask('nonexistent-task-id');
    expect(result).toBe(false);
  });
});

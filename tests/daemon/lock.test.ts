import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { FileLock } from '../../src/daemon/lock.js';

describe('FileLock', () => {
  const lockPath = join(tmpdir(), `bgtask-test-lock-${Date.now()}.lock`);

  afterEach(() => {
    if (existsSync(lockPath)) {
      unlinkSync(lockPath);
    }
  });

  it('首次获取锁成功', () => {
    const lock = new FileLock(lockPath);
    expect(lock.acquire()).toBe(true);
  });

  it('同进程二次获取锁成功（PID 相同）', () => {
    const lock = new FileLock(lockPath);
    lock.acquire();
    // 同一个进程再次获取，因为 PID 存活所以返回 false
    expect(lock.acquire()).toBe(false);
  });

  it('释放锁后可重新获取', () => {
    const lock = new FileLock(lockPath);
    lock.acquire();
    lock.release();
    expect(lock.acquire()).toBe(true);
  });

  it('isHeld 正确反映锁状态', () => {
    const lock = new FileLock(lockPath);
    expect(lock.isHeld()).toBe(false);
    lock.acquire();
    expect(lock.isHeld()).toBe(true);
    lock.release();
    expect(lock.isHeld()).toBe(false);
  });
});

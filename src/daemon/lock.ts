import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';

/**
 * 简单的文件锁实现，防止守护进程重复启动。
 */
export class FileLock {
  constructor(private lockPath: string) {}

  acquire(): boolean {
    if (existsSync(this.lockPath)) {
      const pid = parseInt(readFileSync(this.lockPath, 'utf-8').trim());
      if (this.isAlive(pid)) {
        return false;
      }
      // 残留锁文件
      this.release();
    }
    writeFileSync(this.lockPath, String(process.pid));
    return true;
  }

  release(): void {
    if (existsSync(this.lockPath)) {
      unlinkSync(this.lockPath);
    }
  }

  isHeld(): boolean {
    if (!existsSync(this.lockPath)) return false;
    const pid = parseInt(readFileSync(this.lockPath, 'utf-8').trim());
    return this.isAlive(pid);
  }

  private isAlive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }
}

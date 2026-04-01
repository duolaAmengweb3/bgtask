/**
 * 冷却时间管理器。
 * 记录上次执行时间，防止在冷却期内重复触发。
 */
export class CooldownManager {
  private lastExecutionTime = 0;

  constructor(private cooldownSeconds: number) {}

  canExecute(): { allowed: boolean; remainingSeconds?: number } {
    if (this.cooldownSeconds <= 0) return { allowed: true };

    const now = Date.now();
    const elapsed = (now - this.lastExecutionTime) / 1000;

    if (this.lastExecutionTime > 0 && elapsed < this.cooldownSeconds) {
      return {
        allowed: false,
        remainingSeconds: Math.ceil(this.cooldownSeconds - elapsed),
      };
    }

    return { allowed: true };
  }

  recordExecution(): void {
    this.lastExecutionTime = Date.now();
  }

  reset(): void {
    this.lastExecutionTime = 0;
  }
}

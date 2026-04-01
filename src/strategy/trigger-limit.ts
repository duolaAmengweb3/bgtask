export class TriggerLimiter {
  private triggerCount = 0;
  private lastTriggerTime = 0;

  constructor(
    private maxTriggers: number,       // 0 = 无限
    private cooldownSeconds: number,   // 冷却时间
  ) {}

  canTrigger(): { allowed: boolean; reason?: string } {
    // 检查次数限制
    if (this.maxTriggers > 0 && this.triggerCount >= this.maxTriggers) {
      return { allowed: false, reason: `已达最大触发次数 ${this.maxTriggers}` };
    }

    // 检查冷却时间
    const now = Date.now();
    const elapsed = (now - this.lastTriggerTime) / 1000;
    if (this.lastTriggerTime > 0 && elapsed < this.cooldownSeconds) {
      const remaining = Math.ceil(this.cooldownSeconds - elapsed);
      return { allowed: false, reason: `冷却中，剩余 ${remaining} 秒` };
    }

    return { allowed: true };
  }

  recordTrigger(): void {
    this.triggerCount++;
    this.lastTriggerTime = Date.now();
  }

  reset(): void {
    this.triggerCount = 0;
    this.lastTriggerTime = 0;
  }
}

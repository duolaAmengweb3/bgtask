import { describe, it, expect, beforeEach } from 'vitest';
import { TriggerLimiter } from '../../src/strategy/trigger-limit.js';

describe('TriggerLimiter', () => {
  let limiter: TriggerLimiter;

  describe('次数限制', () => {
    beforeEach(() => {
      limiter = new TriggerLimiter(3, 0); // 3 次，无冷却
    });

    it('未达上限时允许触发', () => {
      expect(limiter.canTrigger().allowed).toBe(true);
    });

    it('达到上限后拒绝触发', () => {
      limiter.recordTrigger();
      limiter.recordTrigger();
      limiter.recordTrigger();
      expect(limiter.canTrigger().allowed).toBe(false);
      expect(limiter.canTrigger().reason).toContain('最大触发次数');
    });

    it('重置后可以重新触发', () => {
      limiter.recordTrigger();
      limiter.recordTrigger();
      limiter.recordTrigger();
      limiter.reset();
      expect(limiter.canTrigger().allowed).toBe(true);
    });
  });

  describe('冷却时间', () => {
    it('冷却期内拒绝触发', () => {
      limiter = new TriggerLimiter(0, 3600); // 无限次，1 小时冷却
      limiter.recordTrigger();
      const result = limiter.canTrigger();
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('冷却中');
    });
  });

  describe('无限次模式', () => {
    it('maxTriggers=0 时不限制次数', () => {
      limiter = new TriggerLimiter(0, 0);
      for (let i = 0; i < 100; i++) {
        limiter.recordTrigger();
      }
      expect(limiter.canTrigger().allowed).toBe(true);
    });
  });
});

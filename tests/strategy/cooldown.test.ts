import { describe, it, expect } from 'vitest';
import { CooldownManager } from '../../src/strategy/cooldown.js';

describe('CooldownManager', () => {
  it('首次执行允许', () => {
    const mgr = new CooldownManager(3600);
    expect(mgr.canExecute().allowed).toBe(true);
  });

  it('冷却期内拒绝', () => {
    const mgr = new CooldownManager(3600);
    mgr.recordExecution();
    const result = mgr.canExecute();
    expect(result.allowed).toBe(false);
    expect(result.remainingSeconds).toBeGreaterThan(0);
  });

  it('冷却时间为 0 时永远允许', () => {
    const mgr = new CooldownManager(0);
    mgr.recordExecution();
    expect(mgr.canExecute().allowed).toBe(true);
  });

  it('重置后可以执行', () => {
    const mgr = new CooldownManager(3600);
    mgr.recordExecution();
    mgr.reset();
    expect(mgr.canExecute().allowed).toBe(true);
  });
});

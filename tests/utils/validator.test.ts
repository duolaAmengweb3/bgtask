import { describe, it, expect } from 'vitest';
import { validateSymbol, validateAmount, validatePercent, validateDuration } from '../../src/utils/validator.js';

describe('Validators', () => {
  describe('validateSymbol', () => {
    it('BTCUSDT 合法', () => {
      expect(validateSymbol('BTCUSDT')).toBe(true);
    });

    it('ETHUSDT 合法', () => {
      expect(validateSymbol('ETHUSDT')).toBe(true);
    });

    it('空字符串不合法', () => {
      expect(validateSymbol('')).toBe(false);
    });

    it('无 USDT 后缀不合法', () => {
      expect(validateSymbol('BTC')).toBe(false);
    });
  });

  describe('validateAmount', () => {
    it('正数合法', () => {
      expect(validateAmount(100).valid).toBe(true);
    });

    it('0 不合法', () => {
      expect(validateAmount(0).valid).toBe(false);
    });

    it('负数不合法', () => {
      expect(validateAmount(-100).valid).toBe(false);
    });

    it('小于 1 不合法', () => {
      expect(validateAmount(0.5).valid).toBe(false);
    });
  });

  describe('validatePercent', () => {
    it('0-100 合法', () => {
      expect(validatePercent(50, 'test').valid).toBe(true);
    });

    it('超过 100 不合法', () => {
      expect(validatePercent(101, 'test').valid).toBe(false);
    });

    it('负数不合法', () => {
      expect(validatePercent(-1, 'test').valid).toBe(false);
    });
  });

  describe('validateDuration', () => {
    it('正常时长合法', () => {
      expect(validateDuration(3600).valid).toBe(true);
    });

    it('小于 10 秒不合法', () => {
      expect(validateDuration(5).valid).toBe(false);
    });

    it('超过 7 天不合法', () => {
      expect(validateDuration(8 * 24 * 3600).valid).toBe(false);
    });
  });
});

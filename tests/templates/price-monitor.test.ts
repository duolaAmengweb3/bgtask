import { describe, it, expect } from 'vitest';
import { PriceMonitor } from '../../src/monitor/price-monitor.js';

describe('PriceMonitor', () => {
  describe('checkTrigger', () => {
    const monitor = new PriceMonitor();

    it('价格下跌超过阈值时触发', () => {
      const result = monitor.checkTrigger('BTCUSDT', 95000, {
        type: 'price_drop',
        value: 3,
        basePrice: 100000,
      });
      expect(result).toBe(true);
    });

    it('价格下跌未达阈值时不触发', () => {
      const result = monitor.checkTrigger('BTCUSDT', 98000, {
        type: 'price_drop',
        value: 3,
        basePrice: 100000,
      });
      expect(result).toBe(false);
    });

    it('价格上涨超过阈值时触发', () => {
      const result = monitor.checkTrigger('BTCUSDT', 106000, {
        type: 'price_rise',
        value: 5,
        basePrice: 100000,
      });
      expect(result).toBe(true);
    });

    it('price_cross 任意方向超过阈值都触发', () => {
      expect(monitor.checkTrigger('BTCUSDT', 95000, {
        type: 'price_cross',
        value: 3,
        basePrice: 100000,
      })).toBe(true);

      expect(monitor.checkTrigger('BTCUSDT', 104000, {
        type: 'price_cross',
        value: 3,
        basePrice: 100000,
      })).toBe(true);
    });

    it('无基准价格时不触发', () => {
      const result = monitor.checkTrigger('UNKNOWN', 100, {
        type: 'price_drop',
        value: 3,
      });
      expect(result).toBe(false);
    });
  });
});

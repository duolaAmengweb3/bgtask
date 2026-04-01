import { EventEmitter } from 'node:events';
import { PriceMonitor } from './price-monitor.js';
import { VolumeMonitor } from './volume-monitor.js';
import type { BitgetProvider } from '../provider/types.js';

export interface DetectedEvent {
  type: string;
  symbol: string;
  timestamp: number;
  severity: 'low' | 'medium' | 'high';
  details: string;
  data: Record<string, number>;
}

export class EventDetector extends EventEmitter {
  private priceMonitor: PriceMonitor;
  private volumeMonitor: VolumeMonitor;
  private detectedEvents: DetectedEvent[] = [];

  constructor(private provider: BitgetProvider) {
    super();
    this.priceMonitor = new PriceMonitor();
    this.volumeMonitor = new VolumeMonitor();
  }

  async start(symbols: string[], config: {
    priceThreshold: number;
    volumeThreshold: number;
    window: number;
  }): Promise<void> {
    await Promise.all([
      this.priceMonitor.start(symbols),
      this.volumeMonitor.start(symbols),
    ]);

    // 价格异动检测
    this.priceMonitor.on('price', (update) => {
      if (Math.abs(update.change24h) >= config.priceThreshold) {
        const event: DetectedEvent = {
          type: 'price_spike',
          symbol: update.symbol,
          timestamp: Date.now(),
          severity: Math.abs(update.change24h) >= config.priceThreshold * 2 ? 'high' : 'medium',
          details: `${update.symbol} 价格变动 ${update.change24h.toFixed(2)}%`,
          data: { price: update.price, change: update.change24h },
        };
        this.detectedEvents.push(event);
        this.emit('event', event);
      }
    });

    // 成交量异动检测
    this.volumeMonitor.on('volume', (update) => {
      if (update.surgeRatio >= config.volumeThreshold) {
        const event: DetectedEvent = {
          type: 'volume_surge',
          symbol: update.symbol,
          timestamp: Date.now(),
          severity: update.surgeRatio >= config.volumeThreshold * 2 ? 'high' : 'medium',
          details: `${update.symbol} 成交量突增 ${update.surgeRatio.toFixed(1)}x`,
          data: { volume: update.volume, avgVolume: update.avgVolume, surgeRatio: update.surgeRatio },
        };
        this.detectedEvents.push(event);
        this.emit('event', event);
      }
    });

    // 资金费率异常检测（定时轮询）
    this.startFundingRateCheck(symbols, config.window);
  }

  private startFundingRateCheck(symbols: string[], intervalMs: number): void {
    setInterval(async () => {
      for (const symbol of symbols) {
        try {
          const result = await this.provider.call('futures', 'futures_get_funding_rate', { symbol });
          if (!result.success) continue;

          const rate = parseFloat((result.data as any)?.data?.fundingRate || '0');
          const absRate = Math.abs(rate);

          // 资金费率超过 0.1% 视为异常
          if (absRate >= 0.001) {
            const event: DetectedEvent = {
              type: 'funding_anomaly',
              symbol,
              timestamp: Date.now(),
              severity: absRate >= 0.003 ? 'high' : 'medium',
              details: `${symbol} 资金费率异常: ${(rate * 100).toFixed(4)}%`,
              data: { fundingRate: rate },
            };
            this.detectedEvents.push(event);
            this.emit('event', event);
          }
        } catch {
          // 忽略单次查询失败
        }
      }
    }, intervalMs * 1000);
  }

  getRecentEvents(limit = 10): DetectedEvent[] {
    return this.detectedEvents.slice(-limit);
  }

  stop(): void {
    this.priceMonitor.stop();
    this.volumeMonitor.stop();
  }
}

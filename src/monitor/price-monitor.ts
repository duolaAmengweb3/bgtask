import WebSocket from 'ws';
import { EventEmitter } from 'node:events';
import { HttpsProxyAgent } from 'https-proxy-agent';

interface PriceUpdate {
  symbol: string;
  price: number;
  timestamp: number;
  change24h: number;
}

interface TriggerCondition {
  type: 'price_drop' | 'price_rise' | 'price_cross';
  value: number;
  basePrice?: number;
}

export class PriceMonitor extends EventEmitter {
  private ws: WebSocket | null = null;
  private symbols: string[] = [];
  private baselinePrices: Map<string, number> = new Map();
  private reconnectAttempts = 0;
  private maxReconnects = 10;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private wsUrl = 'wss://ws.bitget.com/v2/ws/public') {
    super();
  }

  async start(symbols: string[]): Promise<void> {
    this.symbols = symbols;
    await this.connect();
  }

  private async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const proxy = process.env.https_proxy || process.env.http_proxy || process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
      const wsOpts = proxy ? { agent: new HttpsProxyAgent(proxy) } : {};
      this.ws = new WebSocket(this.wsUrl, wsOpts);

      this.ws.on('open', () => {
        this.reconnectAttempts = 0;
        this.subscribe();
        resolve();
      });

      this.ws.on('message', (data: Buffer) => {
        this.handleMessage(data.toString());
      });

      this.ws.on('close', () => {
        this.scheduleReconnect();
      });

      this.ws.on('error', (err) => {
        this.emit('error', err);
        if (this.reconnectAttempts === 0) reject(err);
      });

      this.startHeartbeat();
    });
  }

  private subscribe(): void {
    const args = this.symbols.map(symbol => ({
      instType: 'SPOT',
      channel: 'ticker',
      instId: symbol,
    }));

    this.ws?.send(JSON.stringify({ op: 'subscribe', args }));
  }

  private handleMessage(raw: string): void {
    if (raw === 'pong') return;

    try {
      const msg = JSON.parse(raw);

      if (msg.data && Array.isArray(msg.data)) {
        for (const item of msg.data) {
          const update: PriceUpdate = {
            symbol: item.instId,
            price: parseFloat(item.last || item.lastPr),
            timestamp: Date.now(),
            change24h: parseFloat(item.change24h || '0'),
          };

          // 记录基准价格
          if (!this.baselinePrices.has(update.symbol)) {
            this.baselinePrices.set(update.symbol, update.price);
          }

          this.emit('price', update);
        }
      }
    } catch {
      // 忽略非 JSON 消息
    }
  }

  /** 检查是否触发条件 */
  checkTrigger(symbol: string, currentPrice: number, condition: TriggerCondition): boolean {
    const basePrice = condition.basePrice ?? this.baselinePrices.get(symbol);
    if (!basePrice) return false;

    const changePercent = ((currentPrice - basePrice) / basePrice) * 100;

    switch (condition.type) {
      case 'price_drop':
        return changePercent <= -condition.value;
      case 'price_rise':
        return changePercent >= condition.value;
      case 'price_cross':
        return Math.abs(changePercent) >= condition.value;
      default:
        return false;
    }
  }

  private startHeartbeat(): void {
    this.heartbeatTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send('ping');
      }
    }, 25_000);
  }

  private scheduleReconnect(): void {
    if (this.reconnectAttempts >= this.maxReconnects) {
      this.emit('fatal', new Error('Max reconnection attempts reached'));
      return;
    }
    this.reconnectAttempts++;
    const delay = Math.min(1000 * 2 ** this.reconnectAttempts, 60_000);
    setTimeout(() => this.connect(), delay);
  }

  stop(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }
}

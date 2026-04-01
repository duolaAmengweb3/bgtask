import WebSocket from 'ws';
import { EventEmitter } from 'node:events';
import { HttpsProxyAgent } from 'https-proxy-agent';

interface VolumeUpdate {
  symbol: string;
  volume: number;
  timestamp: number;
  avgVolume: number;
  surgeRatio: number;
}

export class VolumeMonitor extends EventEmitter {
  private ws: WebSocket | null = null;
  private symbols: string[] = [];
  private volumeHistory: Map<string, number[]> = new Map();
  private windowSize: number;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private wsUrl = 'wss://ws.bitget.com/v2/ws/public',
    windowSize = 60 // 默认 60 个数据点计算均值
  ) {
    super();
    this.windowSize = windowSize;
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
        this.subscribe();
        resolve();
      });

      this.ws.on('message', (data: Buffer) => {
        this.handleMessage(data.toString());
      });

      this.ws.on('close', () => {
        setTimeout(() => this.connect(), 5000);
      });

      this.ws.on('error', (err) => {
        this.emit('error', err);
        reject(err);
      });

      this.heartbeatTimer = setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.ws.send('ping');
        }
      }, 25_000);
    });
  }

  private subscribe(): void {
    const args = this.symbols.map(symbol => ({
      instType: 'SPOT',
      channel: 'trade',
      instId: symbol,
    }));

    this.ws?.send(JSON.stringify({ op: 'subscribe', args }));
  }

  private handleMessage(raw: string): void {
    if (raw === 'pong') return;

    try {
      const msg = JSON.parse(raw);
      if (!msg.data || !Array.isArray(msg.data)) return;

      for (const trade of msg.data) {
        const symbol = trade.instId || msg.arg?.instId;
        if (!symbol) continue;

        const volume = parseFloat(trade.sz || trade.size || '0');
        if (!this.volumeHistory.has(symbol)) {
          this.volumeHistory.set(symbol, []);
        }

        const history = this.volumeHistory.get(symbol)!;
        history.push(volume);

        // 保持窗口大小
        if (history.length > this.windowSize) {
          history.shift();
        }

        // 计算均值和突增比
        if (history.length >= 10) {
          const avgVolume = history.reduce((a, b) => a + b, 0) / history.length;
          const surgeRatio = avgVolume > 0 ? volume / avgVolume : 0;

          const update: VolumeUpdate = {
            symbol,
            volume,
            timestamp: Date.now(),
            avgVolume,
            surgeRatio,
          };

          this.emit('volume', update);
        }
      }
    } catch {
      // 忽略非 JSON 消息
    }
  }

  checkSurge(symbol: string, threshold: number): boolean {
    const history = this.volumeHistory.get(symbol);
    if (!history || history.length < 10) return false;

    const avgVolume = history.reduce((a, b) => a + b, 0) / history.length;
    const latest = history[history.length - 1];

    return avgVolume > 0 && (latest / avgVolume) >= threshold;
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

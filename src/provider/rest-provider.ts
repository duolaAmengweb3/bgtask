import { createHmac } from 'node:crypto';
import { ProxyAgent, fetch as undiciFetch } from 'undici';
import type { BitgetProvider, ToolResult } from './types.js';

/**
 * 直接通过 HTTP 调用 Bitget REST API。
 * 不依赖 bitget-core 或 bgc CLI，仅需 API Key 环境变量。
 * 能力有限（仅覆盖核心交易端点），作为最终降级方案。
 * 自动检测 https_proxy / http_proxy 环境变量走代理。
 */
export class RestProvider implements BitgetProvider {
  readonly name = 'rest-api';

  private apiKey = process.env.BITGET_API_KEY ?? '';
  private secretKey = process.env.BITGET_SECRET_KEY ?? '';
  private passphrase = process.env.BITGET_PASSPHRASE ?? '';
  private baseUrl = 'https://api.bitget.com';

  private getDispatcher() {
    const proxy = process.env.https_proxy || process.env.http_proxy || process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
    return proxy ? new ProxyAgent(proxy) : undefined;
  }

  private async proxyFetch(url: string, init?: RequestInit): Promise<Response> {
    const dispatcher = this.getDispatcher();
    return undiciFetch(url, { ...init, dispatcher } as any) as unknown as Response;
  }

  async check() {
    if (!this.apiKey || !this.secretKey || !this.passphrase) {
      return {
        available: false,
        detail: 'REST 降级需要 BITGET_API_KEY / SECRET_KEY / PASSPHRASE 环境变量',
      };
    }
    try {
      const res = await this.proxyFetch(`${this.baseUrl}/api/v2/public/time`);
      if (res.ok) return { available: true, detail: 'REST API 可用（降级模式）' };
      return { available: false, detail: `REST API 返回 ${res.status}` };
    } catch {
      return { available: false, detail: '无法连接 Bitget REST API' };
    }
  }

  /** 工具名到 REST 端点的映射（仅覆盖 bgtask 实际使用的工具） */
  private static TOOL_MAP: Record<string, { method: string; path: string }> = {
    spot_get_ticker: { method: 'GET', path: '/api/v2/spot/market/tickers' },
    futures_get_positions: { method: 'GET', path: '/api/v2/mix/position/all-position' },
    spot_place_order: { method: 'POST', path: '/api/v2/spot/trade/place-order' },
    futures_place_order: { method: 'POST', path: '/api/v2/mix/order/place-order' },
    copy_get_traders: { method: 'GET', path: '/api/v2/copy/mix-broker/query-traders' },
    copy_place_order: { method: 'POST', path: '/api/v2/copy/mix-follower/settings' },
    copy_get_positions: { method: 'GET', path: '/api/v2/copy/mix-follower/query-current-orders' },
    get_account_assets: { method: 'GET', path: '/api/v2/account/all-account-balance' },
  };

  async call<T = unknown>(
    _module: string,
    tool: string,
    params: Record<string, string | number | boolean> = {}
  ): Promise<ToolResult<T>> {
    const endpoint = RestProvider.TOOL_MAP[tool];
    if (!endpoint) {
      return {
        success: false,
        data: null as T,
        error: `REST 降级模式不支持工具 ${tool}，请安装 bitget-core`,
      };
    }

    try {
      const timestamp = Date.now().toString();
      const qs = endpoint.method === 'GET'
        ? new URLSearchParams(params as Record<string, string>).toString()
        : '';
      const queryString = qs ? '?' + qs : '';
      const body = endpoint.method === 'POST' ? JSON.stringify(params) : '';
      const signPayload = timestamp + endpoint.method + endpoint.path + queryString + body;
      const sign = createHmac('sha256', this.secretKey)
        .update(signPayload)
        .digest('base64');

      const res = await this.proxyFetch(`${this.baseUrl}${endpoint.path}${queryString}`, {
        method: endpoint.method,
        headers: {
          'ACCESS-KEY': this.apiKey,
          'ACCESS-SIGN': sign,
          'ACCESS-TIMESTAMP': timestamp,
          'ACCESS-PASSPHRASE': this.passphrase,
          'Content-Type': 'application/json',
          'locale': 'en-US',
        },
        body: endpoint.method === 'POST' ? body : undefined,
      });

      const data = await res.json();
      if (data.code === '00000') {
        return { success: true, data: data as T };
      }
      return { success: false, data: null as T, error: `${data.code}: ${data.msg}` };
    } catch (err) {
      return {
        success: false,
        data: null as T,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

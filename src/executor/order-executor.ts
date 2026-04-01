import type { BitgetProvider, ToolResult } from '../provider/types.js';
import { RestProvider } from '../provider/rest-provider.js';

/**
 * 下单执行器，封装常用操作。
 * 所有方法通过 Provider 调用，不直接依赖 bgc/REST。
 */
export class OrderExecutor {
  constructor(private provider: BitgetProvider) {}

  /** 当主 Provider 不支持某工具时，尝试 REST 降级 */
  private async callWithFallback(
    category: string,
    tool: string,
    params?: Record<string, any>,
  ): Promise<ToolResult> {
    const result = await this.provider.call(category, tool, params);
    if (!result.success && result.error?.includes('不存在')) {
      const rest = new RestProvider();
      const check = await rest.check();
      if (check.available) return rest.call(category, tool, params);
    }
    return result;
  }

  async getTicker(symbol: string) {
    // 优先 spot ticker，失败则降级到 futures ticker
    const spotResult = await this.provider.call('spot', 'spot_get_ticker', { symbol });
    if (spotResult.success && spotResult.data) {
      // 处理数组返回（全量 ticker）或单个对象
      const data = spotResult.data as any;
      if (Array.isArray(data)) {
        const found = data.find((t: any) => t.symbol === symbol);
        if (found) return { success: true, data: found };
      }
      if (data?.lastPr || data?.last) return spotResult;
    }
    // 降级到合约 ticker
    const futuresResult = await this.provider.call('futures', 'futures_get_ticker', {
      productType: 'USDT-FUTURES', symbol,
    });
    if (futuresResult.success && futuresResult.data) {
      const data = futuresResult.data as any;
      if (Array.isArray(data)) {
        const found = data.find((t: any) => t.symbol === symbol);
        if (found) return { success: true, data: found };
      }
      return futuresResult;
    }
    return spotResult; // 返回原始错误
  }

  getPositions() {
    return this.provider.call('futures', 'futures_get_positions');
  }

  placeSpotOrder(params: {
    symbol: string;
    side: 'buy' | 'sell';
    orderType: 'market' | 'limit';
    size: string;
    price?: string;
  }) {
    return this.provider.call('spot', 'spot_place_order', params);
  }

  placeFuturesOrder(params: {
    symbol: string;
    side: string;
    orderType: string;
    size: string;
    leverage?: number;
  }) {
    return this.provider.call('futures', 'futures_place_order', params);
  }

  getTraders() {
    return this.callWithFallback('copytrading', 'copy_get_traders');
  }

  placeCopyOrder(params: Record<string, string | number | boolean>) {
    return this.callWithFallback('copytrading', 'copy_place_order', params);
  }

  getCopyPositions() {
    return this.callWithFallback('copytrading', 'copy_get_positions');
  }

  getAccountAssets(accountType?: string, coin?: string) {
    if (!accountType && !coin) {
      return this.provider.call('account', 'get_account_assets');
    }
    const params: Record<string, string> = {};
    if (accountType) params.accountType = accountType;
    if (coin) params.coin = coin;
    return this.provider.call('account', 'get_account_assets', params);
  }

  // ==================== BitPilot 新增方法 ====================

  getFundingRate(symbol: string, history = false) {
    return this.provider.call('futures', 'futures_get_funding_rate', {
      productType: 'USDT-FUTURES',
      symbol,
      ...(history ? { history: true } : {}),
    });
  }

  getFuturesTicker(symbol: string) {
    return this.provider.call('futures', 'futures_get_ticker', {
      productType: 'USDT-FUTURES',
      symbol,
    });
  }

  getDepth(symbol: string, limit = 5) {
    return this.provider.call('spot', 'spot_get_depth', {
      symbol,
      limit: String(limit),
    });
  }

  setLeverage(symbol: string, leverage: number) {
    return this.provider.call('futures', 'futures_set_leverage', {
      productType: 'USDT-FUTURES',
      symbol,
      marginCoin: 'USDT',
      leverage: String(leverage),
    });
  }

  updateFuturesConfig(symbol: string, setting: string, value: string) {
    return this.provider.call('futures', 'futures_update_config', {
      productType: 'USDT-FUTURES',
      symbol,
      marginCoin: 'USDT',
      setting,
      value,
    });
  }

  getFuturesPositions(symbol?: string) {
    const params: Record<string, string> = { productType: 'USDT-FUTURES' };
    if (symbol) params.symbol = symbol;
    return this.provider.call('futures', 'futures_get_positions', params);
  }

  placeFuturesOrderFull(params: {
    symbol: string;
    side: string;
    orderType: string;
    size: string;
    marginMode?: string;
    reduceOnly?: string;
    price?: string;
  }) {
    return this.provider.call('futures', 'futures_place_order', {
      orders: [
        {
          symbol: params.symbol,
          productType: 'USDT-FUTURES',
          marginCoin: 'USDT',
          side: params.side,
          orderType: params.orderType,
          size: params.size,
          ...(params.marginMode ? { marginMode: params.marginMode } : {}),
          ...(params.reduceOnly ? { reduceOnly: params.reduceOnly } : {}),
          ...(params.price ? { price: params.price } : {}),
        },
      ],
    } as any);
  }

  placeSpotOrderFull(params: {
    symbol: string;
    side: string;
    orderType: string;
    size: string;
    price?: string;
  }) {
    return this.provider.call('spot', 'spot_place_order', {
      orders: [
        {
          symbol: params.symbol,
          side: params.side,
          orderType: params.orderType,
          size: params.size,
          ...(params.price ? { price: params.price } : {}),
        },
      ],
    } as any);
  }

  transfer(fromAccountType: string, toAccountType: string, coin: string, amount: string) {
    return this.provider.call('account', 'transfer', {
      fromAccountType,
      toAccountType,
      coin,
      amount,
    });
  }

  async getEarnProducts(coin?: string) {
    const params: Record<string, string> = {};
    if (coin) params.coin = coin;
    const result = await this.provider.call('earn', 'earn_get_products', params);
    if (!result.success && result.error?.includes('unavailable')) {
      return { success: false, data: [] as any, error: 'Earn API 不可用（账户/地区限制）' };
    }
    return result;
  }

  async earnSubscribe(productId: string, amount: string) {
    const result = await this.provider.call('earn', 'earn_subscribe_redeem', {
      action: 'subscribe', productId, amount, periodType: 'flexible',
    });
    if (!result.success && result.error?.includes('unavailable')) {
      return { success: false, data: null as any, error: 'Earn API 不可用' };
    }
    return result;
  }

  async earnRedeem(productId: string, amount: string) {
    const result = await this.provider.call('earn', 'earn_subscribe_redeem', {
      action: 'redeem', productId, amount, periodType: 'flexible',
    });
    if (!result.success && result.error?.includes('unavailable')) {
      return { success: false, data: null as any, error: 'Earn API 不可用' };
    }
    return result;
  }

  async getEarnHoldings(coin?: string) {
    const params: Record<string, string> = { periodType: 'flexible' };
    if (coin) params.coin = coin;
    const result = await this.provider.call('earn', 'earn_get_holdings', params);
    if (!result.success && result.error?.includes('unavailable')) {
      return { success: false, data: [] as any, error: 'Earn API 不可用' };
    }
    return result;
  }

  getCandles(symbol: string, granularity: string, limit = 50) {
    return this.provider.call('futures', 'futures_get_candles', {
      productType: 'USDT-FUTURES',
      symbol,
      granularity,
      limit: String(limit),
    });
  }

  getOpenInterest(symbol: string) {
    return this.provider.call('futures', 'futures_get_open_interest', {
      productType: 'USDT-FUTURES',
      symbol,
    });
  }
}

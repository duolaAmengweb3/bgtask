/**
 * 恐惧贪婪指数 — 调用 alternative.me 公开 API
 * 无需 API Key，无频率限制
 */

import { logger } from '../utils/logger.js';

export interface FearGreedData {
  value: number; // 0-100
  classification: string; // "Extreme Fear" / "Fear" / "Neutral" / "Greed" / "Extreme Greed"
  timestamp: number;
}

let cache: { data: FearGreedData; fetchedAt: number } | null = null;
const CACHE_TTL = 10 * 60 * 1000; // 10 分钟缓存

export async function getFearGreedIndex(): Promise<FearGreedData> {
  // 缓存：恐惧指数每天更新一次，不需要频繁请求
  if (cache && Date.now() - cache.fetchedAt < CACHE_TTL) {
    return cache.data;
  }

  try {
    const response = await fetch('https://api.alternative.me/fng/?limit=1', {
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const json = (await response.json()) as {
      data: { value: string; value_classification: string; timestamp: string }[];
    };
    const item = json.data[0];

    const data: FearGreedData = {
      value: parseInt(item.value, 10),
      classification: item.value_classification,
      timestamp: parseInt(item.timestamp, 10) * 1000,
    };

    cache = { data, fetchedAt: Date.now() };
    return data;
  } catch (err) {
    logger.warn(`获取恐惧贪婪指数失败: ${err}`);

    // 返回缓存（即使过期）或默认中性值
    if (cache) return cache.data;
    return { value: 50, classification: 'Neutral', timestamp: Date.now() };
  }
}

import { describe, it, expect, vi, beforeEach } from 'vitest';

// 在 import 前 mock fetch
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

// 需要动态 import 以便 mock 生效
const { getFearGreedIndex } = await import('../../src/external/fear-greed.js');

describe('getFearGreedIndex', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('正常返回解析正确', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({
        data: [{
          value: '25',
          value_classification: 'Extreme Fear',
          timestamp: '1700000000',
        }],
      }),
    });

    const result = await getFearGreedIndex();
    expect(result.value).toBe(25);
    expect(result.classification).toBe('Extreme Fear');
    expect(result.timestamp).toBe(1700000000000);
  });

  it('API 失败返回缓存值（前一个测试的缓存）', async () => {
    mockFetch.mockRejectedValueOnce(new Error('Network error'));

    const result = await getFearGreedIndex();
    // 模块级缓存存在（来自上一个测试），返回缓存值而非默认值
    expect(result.value).toBe(25);
    expect(result.classification).toBe('Extreme Fear');
  });
});

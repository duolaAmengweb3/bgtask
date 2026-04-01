import { describe, it, expect } from 'vitest';
import { CoreProvider } from '../../src/provider/core-provider.js';
import { CliProvider } from '../../src/provider/cli-provider.js';
import { RestProvider } from '../../src/provider/rest-provider.js';

describe('Provider checks', () => {
  it('CoreProvider check 返回 available 布尔值', async () => {
    const provider = new CoreProvider();
    const result = await provider.check();
    expect(typeof result.available).toBe('boolean');
    expect(typeof result.detail).toBe('string');
  });

  it('CliProvider check 返回 available 布尔值', async () => {
    const provider = new CliProvider();
    const result = await provider.check();
    expect(typeof result.available).toBe('boolean');
    expect(typeof result.detail).toBe('string');
  });

  it('RestProvider 无环境变量时不可用', async () => {
    const oldKey = process.env.BITGET_API_KEY;
    delete process.env.BITGET_API_KEY;

    const provider = new RestProvider();
    const result = await provider.check();
    expect(result.available).toBe(false);

    if (oldKey) process.env.BITGET_API_KEY = oldKey;
  });

  it('CoreProvider name 正确', () => {
    expect(new CoreProvider().name).toBe('bitget-core');
  });

  it('CliProvider name 正确', () => {
    expect(new CliProvider().name).toBe('bgc-cli');
  });

  it('RestProvider name 正确', () => {
    expect(new RestProvider().name).toBe('rest-api');
  });
});

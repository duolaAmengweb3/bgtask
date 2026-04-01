import type { BitgetProvider, ToolResult } from './types.js';

/**
 * 直接调用 bitget-core 的 JS API。
 * 不依赖系统 PATH 中的 bgc 二进制，零子进程开销。
 */
export class CoreProvider implements BitgetProvider {
  readonly name = 'bitget-core';
  private tools: Map<string, any> | null = null;
  private client: any = null;

  async check() {
    try {
      await import('bitget-core');
      return { available: true, detail: 'bitget-core 可用' };
    } catch {
      return { available: false, detail: 'bitget-core 未安装，运行 npm install bitget-core' };
    }
  }

  private async init() {
    if (this.tools) return;

    const { loadConfig, buildTools, BitgetRestClient } = await import('bitget-core');
    // 加载全部 BitPilot 需要的模块（spot + futures + account + earn + convert）
    const config = loadConfig({ readOnly: false, modules: 'spot,futures,account,earn,convert' });
    this.client = new BitgetRestClient(config);
    const toolList = buildTools(config);

    this.tools = new Map();
    for (const tool of toolList) {
      this.tools.set(tool.name, tool);
    }
  }

  async call<T = unknown>(
    module: string,
    tool: string,
    params: Record<string, string | number | boolean> = {}
  ): Promise<ToolResult<T>> {
    await this.init();

    const handler = this.tools!.get(tool);
    if (!handler) {
      return { success: false, data: null as T, error: `工具 ${tool} 不存在` };
    }

    try {
      const result = await handler.handler(params, {
        config: {},
        client: this.client,
      });
      // bitget-core handler 返回 { endpoint, requestTime, data: <actual> }
      // 穿透包装层，只返回 data 部分给调用方
      const unwrapped = (result && typeof result === 'object' && 'endpoint' in result && 'data' in result)
        ? result.data
        : result;
      return { success: true, data: unwrapped as T };
    } catch (err) {
      return {
        success: false,
        data: null as T,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

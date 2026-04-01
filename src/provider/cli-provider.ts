import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { BitgetProvider, ToolResult } from './types.js';

const execFileAsync = promisify(execFile);

/**
 * 通过 execFile('bgc', ...) 调用。
 * 要求用户已全局安装 bitget-client 且 bgc 在 PATH 中。
 */
export class CliProvider implements BitgetProvider {
  readonly name = 'bgc-cli';

  async check() {
    try {
      await execFileAsync('bgc', ['--version'], { timeout: 5000 });
      return { available: true, detail: 'bgc CLI 可用' };
    } catch {
      return { available: false, detail: 'bgc 不在 PATH 中，运行 npm install -g bitget-client' };
    }
  }

  async call<T = unknown>(
    module: string,
    tool: string,
    params: Record<string, string | number | boolean> = {}
  ): Promise<ToolResult<T>> {
    const args = [module, tool];
    for (const [key, value] of Object.entries(params)) {
      args.push(`--${key}`, String(value));
    }

    try {
      const { stdout } = await execFileAsync('bgc', args, {
        timeout: 30_000,
        env: process.env,
      });
      return { success: true, data: JSON.parse(stdout) };
    } catch (err) {
      return {
        success: false,
        data: null as T,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

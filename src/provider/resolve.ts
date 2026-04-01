import { CoreProvider } from './core-provider.js';
import { CliProvider } from './cli-provider.js';
import { RestProvider } from './rest-provider.js';
import type { BitgetProvider } from './types.js';

/**
 * 按优先级检测可用 Provider：core > cli > rest > 报错
 *
 * RestProvider 只需要 API Key 环境变量，不依赖任何 npm 包，
 * 是最后的降级兜底。
 */
export async function resolveProvider(): Promise<BitgetProvider> {
  // 如果配置了代理，优先用 RestProvider（已内置代理支持）
  const hasProxy = !!(process.env.https_proxy || process.env.http_proxy || process.env.HTTPS_PROXY || process.env.HTTP_PROXY);
  if (hasProxy) {
    const rest = new RestProvider();
    const restCheck = await rest.check();
    if (restCheck.available) return rest;
  }

  const core = new CoreProvider();
  const coreCheck = await core.check();
  if (coreCheck.available) return core;

  const cli = new CliProvider();
  const cliCheck = await cli.check();
  if (cliCheck.available) return cli;

  if (!hasProxy) {
    const rest = new RestProvider();
    const restCheck = await rest.check();
    if (restCheck.available) return rest;
  }

  throw new Error(
    '无可用的 Bitget Provider。请选择以下任一方式：\n' +
    '  npm install bitget-core       （推荐，直接调用）\n' +
    '  npm install -g bitget-client  （通过 bgc CLI 调用）\n' +
    '  设置 BITGET_API_KEY 等环境变量 （REST API 降级模式）'
  );
}

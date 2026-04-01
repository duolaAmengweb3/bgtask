/**
 * 模板 Worker 统一入口。
 * daemon-manager.ts 通过 fork('worker.js', ['--template', 'sleep-mode', '--config', '{...}'])
 * 拉起此文件作为子进程。
 *
 * 职责：解析 CLI 参数 → resolve Provider → 调用对应模板函数
 */
import { resolveProvider } from '../provider/resolve.js';
import { runSleepMode } from './sleep-mode.js';
import { runEventMode } from './event-mode.js';
import { runCopyMode } from './copy-mode.js';
import { runSleepYield } from './sleep-yield.js';
import { runAlphaRotator } from './alpha-rotator.js';
import { runYieldPilot } from './yield-pilot.js';
import { runBitPilotPro } from './bitpilot-pro.js';

async function main() {
  const args = process.argv.slice(2);
  const templateIdx = args.indexOf('--template');
  const configIdx = args.indexOf('--config');

  if (templateIdx === -1 || configIdx === -1) {
    console.error('Usage: worker.js --template <name> --config <json>');
    process.exit(1);
  }

  const template = args[templateIdx + 1];
  const config = JSON.parse(args[configIdx + 1]);
  const provider = await resolveProvider();

  switch (template) {
    case 'sleep-mode':
      await runSleepMode(config, provider);
      break;
    case 'event-mode':
      await runEventMode(config, provider);
      break;
    case 'copy-mode':
      await runCopyMode(config, provider);
      break;
    case 'sleep-yield':
      await runSleepYield(config, provider);
      break;
    case 'alpha-rotator':
      await runAlphaRotator(config, provider);
      break;
    case 'yield-pilot':
      await runYieldPilot(config, provider);
      break;
    case 'bitpilot-pro':
      await runBitPilotPro(config, provider);
      break;
    default:
      console.error(`未知模板: ${template}`);
      process.exit(1);
  }
}

main().catch((err) => {
  console.error('Worker 异常退出:', err);
  process.exit(1);
});

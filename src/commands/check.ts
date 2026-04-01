import type { Command } from 'commander';

export function registerCheckCommand(parent: Command) {
  parent
    .command('check')
    .description('检查运行环境和可用 Provider')
    .action(async () => {
      const { CoreProvider } = await import('../provider/core-provider.js');
      const { CliProvider } = await import('../provider/cli-provider.js');
      const { RestProvider } = await import('../provider/rest-provider.js');

      const core = new CoreProvider();
      const cli = new CliProvider();
      const rest = new RestProvider();

      const coreCheck = await core.check();
      const cliCheck = await cli.check();
      const restCheck = await rest.check();

      console.log(`${coreCheck.available ? '✓' : '✗'} ${coreCheck.detail}`);
      console.log(`${cliCheck.available ? '✓' : '✗'} ${cliCheck.detail}`);
      console.log(`${restCheck.available ? '✓' : '✗'} ${restCheck.detail}`);

      if (!coreCheck.available && !cliCheck.available && !restCheck.available) {
        console.log('\n✗ 无可用 Provider，请安装 bitget-core 或 bitget-client，或配置 API Key 环境变量');
        process.exit(1);
      }

      const hasKey = !!process.env.BITGET_API_KEY;
      const hasSecret = !!process.env.BITGET_SECRET_KEY;
      const hasPass = !!process.env.BITGET_PASSPHRASE;
      console.log('');
      console.log(`${hasKey ? '✓' : '✗'} BITGET_API_KEY`);
      console.log(`${hasSecret ? '✓' : '✗'} BITGET_SECRET_KEY`);
      console.log(`${hasPass ? '✓' : '✗'} BITGET_PASSPHRASE`);

      if (!hasKey || !hasSecret || !hasPass) {
        console.log('\n请设置环境变量后再使用交易功能');
      }
    });
}

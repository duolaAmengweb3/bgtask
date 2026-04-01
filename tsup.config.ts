import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: ['src/cli.ts'],
    format: ['esm'],
    target: 'node18',
    splitting: false,
    clean: true,
    dts: true,
    external: ['bitget-core'],
    banner: {
      js: '#!/usr/bin/env node',
    },
  },
  {
    entry: {
      'templates/worker': 'src/templates/worker.ts',
      'daemon/daemon-process': 'src/daemon/daemon-process.ts',
      'bot/telegram-bot': 'src/bot/telegram-bot.ts',
    },
    format: ['esm'],
    target: 'node18',
    splitting: false,
    dts: true,
    external: ['bitget-core'],
  },
]);

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const TASK_DIR = join(homedir(), '.bgtask');
const CONFIG_FILE = join(TASK_DIR, 'config.json');

export interface AppConfig {
  defaultRiskProfile: string;
  defaultSymbol: string;
  notifications: {
    telegram: { botToken: string; chatId: string };
    webhook: string;
  };
  logging: {
    level: string;
    maxFiles: number;
  };
}

const DEFAULT_CONFIG: AppConfig = {
  defaultRiskProfile: 'conservative',
  defaultSymbol: 'BTCUSDT',
  notifications: {
    telegram: { botToken: '', chatId: '' },
    webhook: '',
  },
  logging: {
    level: 'info',
    maxFiles: 30,
  },
};

export function loadAppConfig(): AppConfig {
  mkdirSync(TASK_DIR, { recursive: true });

  if (!existsSync(CONFIG_FILE)) {
    return DEFAULT_CONFIG;
  }

  try {
    const raw = readFileSync(CONFIG_FILE, 'utf-8');
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function saveAppConfig(config: Partial<AppConfig>): void {
  mkdirSync(TASK_DIR, { recursive: true });
  const current = loadAppConfig();
  const merged = { ...current, ...config };
  writeFileSync(CONFIG_FILE, JSON.stringify(merged, null, 2));
}

/** 睡觉模式默认参数 */
export const SLEEP_MODE_DEFAULTS = {
  symbol: 'BTCUSDT',
  triggerType: 'price_drop' as const,
  triggerValue: 2.5,
  action: 'buy' as const,
  amount: 100,
  orderType: 'market' as const,
  riskProfile: 'conservative' as const,
  maxTriggers: 1,
  cooldown: 3600,
  checkPosition: true,
  volatilityGuard: 5,
  duration: 28800,
  dryRun: false,
};

/** 事件模式默认参数 */
export const EVENT_MODE_DEFAULTS = {
  symbol: 'BTCUSDT',
  eventType: 'price_spike',
  threshold: 3,
  window: 300,
  action: 'alert_only',
  reducePercent: 20,
  positionFilter: 'all',
  allowedActions: 'reduce,alert',
  blockActions: 'open',
  eventCooldown: 7200,
  allowExtExecution: false,
};

/** 复制模式默认参数 */
export const COPY_MODE_DEFAULTS = {
  sortBy: 'roi_drawdown_ratio' as const,
  period: '30d',
  minWinrate: 60,
  maxDrawdown: 20,
  budget: 500,
  maxPerTrader: 200,
  allocation: 'balanced' as const,
  stopLossTrigger: 3,
  maxDrawdownStop: 15,
  autoExecute: false,
};

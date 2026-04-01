import { loadAppConfig } from '../daemon/task-store.js';
import { TelegramChannel } from './telegram.js';
import { WebhookChannel } from './webhook.js';
import { logger } from '../utils/logger.js';

export interface FormattedMessage {
  productName: string;
  event: string;
  title: string;
  details: { label: string; value: string | number }[];
  timestamp: number;
}

export interface NotifyChannel {
  send(message: FormattedMessage): Promise<void>;
}

export interface Notifier {
  send(
    product: string,
    event: string,
    data: Record<string, unknown>,
  ): Promise<void>;
}

const PRODUCT_NAMES: Record<string, string> = {
  'sleep-yield': '睡后引擎 SleepYield',
  'alpha-rotator': '强势雷达 AlphaRotator',
  'yield-pilot': '收益导航 YieldPilot',
  'bitpilot-pro': '全自动驾舱 BitPilot Pro',
  'sleep-mode': '睡觉模式',
  'event-mode': '事件模式',
  'copy-mode': '复制模式',
};

const EVENT_TITLES: Record<string, string> = {
  entry: '开仓成功',
  exit: '平仓完成',
  switch: '收益池切换',
  stop_loss: '止损触发',
  fear_exit: '恐惧避险启动',
  fear_recovery: '恐惧恢复',
  global_shelter: '全局避险启动',
  recovery: '系统恢复运行',
  rebalance: '再平衡完成',
  daily_report: '每日报告',
  funding_settled: '费率结算收入',
  risk_alert: '风险预警',
  opportunity: '发现机会',
  info: '系统信息',
  error: '错误',
};

const EVENT_EMOJIS: Record<string, string> = {
  entry: '🟢',
  exit: '🔴',
  switch: '🔄',
  stop_loss: '⚠️',
  fear_exit: '🛡️',
  fear_recovery: '🟢',
  global_shelter: '🚨',
  recovery: '✅',
  rebalance: '📊',
  daily_report: '📋',
  funding_settled: '💰',
  risk_alert: '⚠️',
  opportunity: '🎯',
  info: '📌',
  error: '❌',
};

export function getEmoji(event: string): string {
  return EVENT_EMOJIS[event] || '📌';
}

function formatMessage(
  product: string,
  event: string,
  data: Record<string, unknown>,
): FormattedMessage {
  const details: { label: string; value: string | number }[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined && value !== null) {
      details.push({
        label: key,
        value: typeof value === 'object' ? JSON.stringify(value) : String(value),
      });
    }
  }

  return {
    productName: PRODUCT_NAMES[product] || product,
    event,
    title: EVENT_TITLES[event] || event,
    details,
    timestamp: Date.now(),
  };
}

export function createNotifier(): Notifier {
  const channels: NotifyChannel[] = [];
  const config = loadAppConfig();

  if (config.notifications.telegram.botToken && config.notifications.telegram.chatId) {
    channels.push(new TelegramChannel(config.notifications.telegram));
  }

  if (config.notifications.webhook) {
    channels.push(new WebhookChannel(config.notifications.webhook));
  }

  return {
    async send(product, event, data) {
      const formatted = formatMessage(product, event, data);
      const emoji = getEmoji(event);

      // 始终输出到日志
      logger.info(`[${emoji} ${formatted.productName}] ${formatted.title}: ${JSON.stringify(data)}`);

      // 发送到外部渠道
      const results = await Promise.allSettled(
        channels.map((ch) => ch.send(formatted)),
      );
      for (const r of results) {
        if (r.status === 'rejected') {
          logger.warn(`通知发送失败: ${r.reason}`);
        }
      }
    },
  };
}

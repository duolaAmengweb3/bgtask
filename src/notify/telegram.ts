import type { NotifyChannel, FormattedMessage } from './notifier.js';
import { getEmoji } from './notifier.js';

/** 转义 Telegram MarkdownV2 特殊字符 */
function escape(text: string): string {
  return text.replace(/[_*[\]()~`>#+\-=|{}.!]/g, '\\$&');
}

interface TelegramConfig {
  botToken: string;
  chatId: string;
}

export class TelegramChannel implements NotifyChannel {
  private readonly apiBase: string;
  private readonly chatId: string;

  constructor(config: TelegramConfig) {
    this.apiBase = `https://api.telegram.org/bot${config.botToken}`;
    this.chatId = config.chatId;
  }

  async send(message: FormattedMessage): Promise<void> {
    const text = this.format(message);

    const response = await fetch(`${this.apiBase}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: this.chatId,
        text,
        parse_mode: 'MarkdownV2',
        disable_web_page_preview: true,
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Telegram API error ${response.status}: ${body}`);
    }
  }

  private format(msg: FormattedMessage): string {
    const emoji = getEmoji(msg.event);
    const lines: string[] = [
      `${emoji} *${escape(msg.productName)}*`,
      escape(msg.title),
      '',
    ];

    for (const d of msg.details) {
      lines.push(`${escape(d.label)}: \`${escape(String(d.value))}\``);
    }

    lines.push('');
    lines.push(`_${escape(new Date(msg.timestamp).toLocaleString('zh-CN'))}_`);

    return lines.join('\n');
  }
}

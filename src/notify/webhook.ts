import type { NotifyChannel, FormattedMessage } from './notifier.js';

export class WebhookChannel implements NotifyChannel {
  constructor(private url: string) {}

  async send(message: FormattedMessage): Promise<void> {
    const response = await fetch(this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        product: message.productName,
        event: message.event,
        title: message.title,
        details: message.details,
        timestamp: message.timestamp,
      }),
    });

    if (!response.ok) {
      throw new Error(`Webhook error ${response.status}: ${await response.text()}`);
    }
  }
}

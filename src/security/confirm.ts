import { createInterface } from 'node:readline';

/**
 * 二次确认拦截器。
 * 用于高危操作前的用户确认。
 */
export async function confirmAction(message: string): Promise<boolean> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(`⚠️  ${message} (y/N): `, (answer) => {
      rl.close();
      resolve(answer.toLowerCase() === 'y' || answer.toLowerCase() === 'yes');
    });
  });
}

/**
 * 检查金额是否超过确认阈值。
 */
export function needsAmountConfirmation(amount: number, threshold: number): boolean {
  return amount > threshold;
}

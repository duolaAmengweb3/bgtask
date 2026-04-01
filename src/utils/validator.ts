export function validateSymbol(symbol: string): boolean {
  return /^[A-Z]{2,10}USDT$/.test(symbol.toUpperCase());
}

export function validateAmount(amount: number): { valid: boolean; reason?: string } {
  if (isNaN(amount) || amount <= 0) {
    return { valid: false, reason: '金额必须为正数' };
  }
  if (amount < 1) {
    return { valid: false, reason: '金额不能小于 1 USDT' };
  }
  return { valid: true };
}

export function validatePercent(value: number, name: string): { valid: boolean; reason?: string } {
  if (isNaN(value) || value < 0 || value > 100) {
    return { valid: false, reason: `${name} 必须在 0-100 之间` };
  }
  return { valid: true };
}

export function validateDuration(seconds: number): { valid: boolean; reason?: string } {
  if (isNaN(seconds) || seconds < 10) {
    return { valid: false, reason: '运行时长至少 10 秒' };
  }
  if (seconds > 7 * 24 * 3600) {
    return { valid: false, reason: '运行时长不能超过 7 天' };
  }
  return { valid: true };
}

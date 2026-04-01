import type { BitgetProvider } from '../provider/types.js';

interface Position {
  symbol: string;
  side: string;
  size: string;
  leverage: string;
  unrealizedPL: string;
}

/**
 * 通过 Provider 查询仓位并检查冲突。
 */
export async function checkPositionConflict(
  provider: BitgetProvider,
  symbol: string,
  intendedSide: 'buy' | 'sell'
): Promise<{ conflict: boolean; details?: string; positions?: Position[] }> {
  const result = await provider.call('futures', 'futures_get_positions');

  if (!result.success) {
    return { conflict: true, details: '无法获取仓位信息，安全起见阻止执行' };
  }

  const positions = (result.data as any)?.data as Position[] ?? [];
  const symbolPositions = positions.filter(
    (p) => p.symbol.toUpperCase().includes(symbol.replace('USDT', '').toUpperCase())
  );

  if (symbolPositions.length === 0) {
    return { conflict: false };
  }

  const hasOpposite = symbolPositions.some((p) => {
    const isLong = p.side === 'long';
    return (intendedSide === 'buy' && !isLong) || (intendedSide === 'sell' && isLong);
  });

  if (hasOpposite) {
    return {
      conflict: true,
      details: `已有 ${symbol} 反方向仓位，存在对冲风险`,
      positions: symbolPositions,
    };
  }

  return { conflict: false, positions: symbolPositions };
}

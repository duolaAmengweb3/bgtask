export interface TraderScore {
  traderId: string;
  score: number;
  allocatedBudget?: number;
}

export interface BudgetConfig {
  budget: number;
  maxPerTrader: number;
  allocation: 'equal' | 'balanced' | 'weighted';
}

/**
 * 预算分配器。
 * 根据交易员评分和配置，分配跟单预算。
 */
export function allocateBudget<T extends TraderScore>(
  traders: T[],
  config: BudgetConfig
): T[] {
  let remaining = config.budget;
  const maxTraders = Math.floor(config.budget / 50); // 最少 50U 起跟
  const selected = traders.slice(0, Math.min(traders.length, maxTraders));

  const totalScore = selected.reduce((sum, t) => sum + (t.score ?? 0), 0);

  return selected.map(t => {
    let budget: number;

    switch (config.allocation) {
      case 'equal':
        budget = Math.min(config.budget / selected.length, config.maxPerTrader);
        break;
      case 'weighted':
        budget = totalScore > 0
          ? Math.min((t.score / totalScore) * config.budget, config.maxPerTrader)
          : config.budget / selected.length;
        break;
      case 'balanced':
      default: {
        // 70% 按评分分配，30% 均分
        const weighted = totalScore > 0 ? (t.score / totalScore) * config.budget * 0.7 : 0;
        const equal = (config.budget * 0.3) / selected.length;
        budget = Math.min(weighted + equal, config.maxPerTrader);
        break;
      }
    }

    budget = Math.min(budget, remaining);
    budget = Math.floor(budget);
    remaining -= budget;

    return { ...t, allocatedBudget: budget };
  });
}

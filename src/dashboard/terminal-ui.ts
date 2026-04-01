/**
 * 终端状态面板
 * 用 ANSI 转义码渲染，无外部 TUI 库依赖
 */

export interface EngineDisplay {
  name: string;
  state: 'running' | 'shelter' | 'idle';
  profit: string;
  action: string;
}

export interface DashboardState {
  isRunning: boolean;
  uptime: string;
  totalProfit: number;
  totalProfitPercent: string;
  todayProfit: number;
  maxDrawdown: string;
  engines: EngineDisplay[];
  recentEvents: { time: string; message: string }[];
  profitHistory: number[];
  fearIndex?: number;
}

// ANSI colors
const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const CYAN = '\x1b[36m';
const WHITE = '\x1b[37m';

function sparkline(values: number[]): string {
  if (values.length === 0) return '';
  const chars = '▁▂▃▄▅▆▇█';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  return values.map((v) => chars[Math.min(7, Math.floor(((v - min) / range) * 7))]).join('');
}

function formatProfit(value: number): string {
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}`;
}

function stateIcon(state: string): string {
  switch (state) {
    case 'running': return '🟢';
    case 'shelter': return '🛡️';
    case 'idle': return '🔵';
    default: return '⚪';
  }
}

function stateLabel(state: string): string {
  switch (state) {
    case 'running': return '运行中';
    case 'shelter': return '避险中';
    case 'idle': return '待命  ';
    default: return '未知  ';
  }
}

function pad(str: string, len: number): string {
  // 简单的中文字符宽度处理
  let width = 0;
  for (const ch of str) {
    width += ch.charCodeAt(0) > 0x7f ? 2 : 1;
  }
  const padding = Math.max(0, len - width);
  return str + ' '.repeat(padding);
}

export function renderDashboard(state: DashboardState): string {
  const width = Math.min(process.stdout.columns || 60, 70);
  const hr = '─'.repeat(width - 2);
  const profitColor = state.totalProfit >= 0 ? GREEN : RED;

  const lines: string[] = [];

  // 顶部
  lines.push(`┌${hr}┐`);

  // 标题
  const statusIcon = state.isRunning ? '🟢' : '🔴';
  const statusText = state.isRunning ? '运行中' : '已停止';
  lines.push(
    `│ ${statusIcon} ${BOLD}BitPilot Pro${RESET} · ${statusText}` +
    `${' '.repeat(Math.max(1, width - 38))}已运行 ${state.uptime} │`,
  );

  lines.push(`├${hr}┤`);

  // 核心指标
  lines.push(
    `│ 💰 总收益   ${profitColor}${formatProfit(state.totalProfit)} USDT  (${state.totalProfitPercent}%)${RESET}${' '.repeat(Math.max(1, width - 45))}│`,
  );
  lines.push(
    `│ 📈 今日收益  ${profitColor}${formatProfit(state.todayProfit)} USDT${RESET}${' '.repeat(Math.max(1, width - 38))}│`,
  );
  lines.push(
    `│ 🛡️  最大回撤  ${state.maxDrawdown}%${' '.repeat(Math.max(1, width - 28))}│`,
  );

  if (state.fearIndex !== undefined) {
    const fgiColor = state.fearIndex < 25 ? RED : state.fearIndex > 75 ? GREEN : YELLOW;
    lines.push(
      `│ 😰 恐惧指数  ${fgiColor}${state.fearIndex}${RESET}${' '.repeat(Math.max(1, width - 26))}│`,
    );
  }

  lines.push(`├${hr}┤`);

  // 引擎状态表
  lines.push(`│ ${DIM}引擎${' '.repeat(10)}状态       收益       动作${RESET}${' '.repeat(Math.max(1, width - 48))}│`);
  lines.push(`│ ${'─'.repeat(width - 4)} │`);

  for (const engine of state.engines) {
    const icon = stateIcon(engine.state);
    const label = stateLabel(engine.state);
    const profitStr = engine.profit.padStart(8);
    const actionStr = engine.action.slice(0, 20);
    lines.push(
      `│ ${pad(engine.name, 12)} ${icon} ${label}  ${profitStr}U  ${actionStr}${' '.repeat(Math.max(1, width - 52 - actionStr.length))}│`,
    );
  }

  lines.push(`├${hr}┤`);

  // 最近事件
  lines.push(`│ ${DIM}最近事件：${RESET}${' '.repeat(width - 14)}│`);
  const events = state.recentEvents.slice(0, 5);
  for (const event of events) {
    const msg = `${event.time}  ${event.message}`.slice(0, width - 6);
    lines.push(`│ ${msg}${' '.repeat(Math.max(1, width - msg.length - 3))}│`);
  }

  if (state.profitHistory.length > 0) {
    lines.push(`├${hr}┤`);
    const spark = sparkline(state.profitHistory);
    lines.push(
      `│ ${DIM}收益走势：${RESET} ${spark} (${state.totalProfitPercent}%)${' '.repeat(Math.max(1, width - spark.length - 22))}│`,
    );
  }

  // 底部
  lines.push(`└${hr}┘`);

  return lines.join('\n');
}

/**
 * 实时刷新面板
 */
export function startDashboardLoop(
  getState: () => Promise<DashboardState>,
  intervalMs = 5000,
): () => void {
  let running = true;

  const loop = async () => {
    while (running) {
      try {
        const state = await getState();
        // 清屏并渲染
        process.stdout.write('\x1b[2J\x1b[H');
        process.stdout.write(renderDashboard(state));
        process.stdout.write(`\n${DIM}按 Ctrl+C 退出${RESET}\n`);
      } catch {
        // ignore render errors
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  };

  loop();

  return () => {
    running = false;
  };
}

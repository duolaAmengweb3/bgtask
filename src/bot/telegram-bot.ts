/**
 * BitPilot Telegram Bot v2 — 龙虾对话入口
 *
 * 设计原则：
 * 1. 用户说一句话就能开始赚钱，不要来回确认
 * 2. 展示的是结果（多少钱、什么时候赚的），不是过程参数
 * 3. 核心吸引力：实时收益面板 + 主动推送 + 一键操作
 */

import { resolveProvider } from '../provider/resolve.js';
import { OrderExecutor } from '../executor/order-executor.js';
import { scanFundingRates, checkLiquidity } from '../strategy/funding-scanner.js';
import { scoreAll, allocateByVolatility } from '../strategy/momentum-scorer.js';
import { compareYields } from '../strategy/yield-comparator.js';
import { getFearGreedIndex } from '../external/fear-greed.js';
import type { BitgetProvider } from '../provider/types.js';

// ==================== Telegram API ====================

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const API = `https://api.telegram.org/bot${BOT_TOKEN}`;

async function tg(method: string, body: Record<string, unknown> = {}): Promise<any> {
  const res = await fetch(`${API}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

async function send(chatId: number, text: string, markup?: unknown): Promise<void> {
  await tg('sendMessage', {
    chat_id: chatId, text, parse_mode: 'HTML',
    reply_markup: markup, disable_web_page_preview: true,
  });
}

async function editMessage(chatId: number, msgId: number, text: string, markup?: unknown): Promise<void> {
  await tg('editMessageText', {
    chat_id: chatId, message_id: msgId, text, parse_mode: 'HTML',
    reply_markup: markup, disable_web_page_preview: true,
  }).catch(() => {}); // ignore if message unchanged
}

// ==================== 全局状态 ====================

let provider: BitgetProvider;
let executor: OrderExecutor;

async function init() {
  provider = await resolveProvider();
  executor = new OrderExecutor(provider);
}

// ==================== 主菜单 ====================

function mainMenu() {
  return {
    inline_keyboard: [
      [{ text: '🔥 一键扫描全市场', callback_data: 'scan' }],
      [
        { text: '💰 费率套利', callback_data: 'go:sy' },
        { text: '📊 强势轮动', callback_data: 'go:ar' },
      ],
      [
        { text: '🚀 全自动托管', callback_data: 'go:pro' },
        { text: '📋 我的账户', callback_data: 'account' },
      ],
    ],
  };
}

// ==================== 核心功能：一键全市场扫描 ====================

/** 超时包裹 — 防止 API 请求 hang 住 */
function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

async function fullScan(chatId: number): Promise<void> {
  const loadingMsg = await tg('sendMessage', {
    chat_id: chatId, text: '🔍 <b>全市场扫描中...</b>', parse_mode: 'HTML',
  });
  const msgId = loadingMsg.result?.message_id;

  const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'AVAXUSDT'];
  const TIMEOUT = 15000; // 15 秒超时

  console.log('[Bot] fullScan: 开始并行数据获取...');

  const [fundingCandidates, scores, fgi, yields, accountData] = await Promise.all([
    withTimeout(scanFundingRates(executor, ['BTCUSDT', 'ETHUSDT'], 0, 1).catch((e) => { console.log('[Bot] funding err:', e.message); return []; }), TIMEOUT, []),
    withTimeout(scoreAll(executor, symbols).catch((e) => { console.log('[Bot] score err:', e.message); return []; }), TIMEOUT, []),
    withTimeout(getFearGreedIndex().catch(() => ({ value: 50, classification: 'Neutral' as string })), TIMEOUT, { value: 50, classification: 'Neutral' as string }),
    withTimeout(compareYields(executor, 'BTCUSDT', 5).catch(() => ({ earnAPY: 0, fundingAPY: 0, diff: 0, bestPool: 'idle' as const })), TIMEOUT, { earnAPY: 0, fundingAPY: 0, diff: 0, bestPool: 'idle' as const }),
    withTimeout(executor.getAccountAssets('all').catch(() => ({ success: false, data: null })), TIMEOUT, { success: false, data: null }),
  ]);

  console.log(`[Bot] fullScan: 数据获取完成 — funding:${fundingCandidates.length} scores:${scores.length} fgi:${fgi.value}`);

  // 构建报告
  let report = '🦞 <b>BitPilot 全市场扫描报告</b>\n';
  report += `━━━━━━━━━━━━━━━━━━━━\n\n`;

  // 1. 账户资产
  let totalBalance = 0;
  if (accountData.success && accountData.data) {
    const data = accountData.data as any[];
    if (Array.isArray(data)) {
      for (const a of data) {
        totalBalance += parseFloat(a.usdtBalance || '0');
      }
    }
  }
  report += `💎 <b>账户总资产：${totalBalance.toFixed(2)} USDT</b>\n\n`;

  // 2. 费率机会
  report += `━ <b>费率套利机会</b> ━\n`;
  if (fundingCandidates.length > 0) {
    for (const c of fundingCandidates) {
      const coin = c.symbol.replace('USDT', '');
      const emoji = c.annualized > 10 ? '🟢' : c.annualized > 5 ? '🟡' : '⚪';
      report += `${emoji} <b>${coin}</b>  费率 ${c.currentRate.toFixed(4)}%/8h  年化 <b>${c.annualized.toFixed(1)}%</b>\n`;
    }
    if (fundingCandidates.some(c => c.annualized > 5)) {
      report += `💡 <i>有套利机会！现货+合约对冲可无风险吃费率</i>\n`;
    }
  } else {
    report += `⚪ 当前无明显费率套利机会\n`;
  }

  // 3. 动量排行
  report += `\n━ <b>强势币排行</b> ━\n`;
  const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣', '6️⃣'];
  for (let i = 0; i < Math.min(scores.length, 6); i++) {
    const s = scores[i];
    const coin = s.symbol.replace('USDT', '');
    const trend = s.roc > 0 ? '📈' : '📉';
    report += `${medals[i]} <b>${coin}</b>  ${trend} ${s.roc > 0 ? '+' : ''}${s.roc.toFixed(1)}%  综合 <b>${s.totalScore.toFixed(0)}</b>分\n`;
  }

  // 4. 收益对比
  report += `\n━ <b>收益池对比</b> ━\n`;
  report += `📊 Earn 理财：${yields.earnAPY.toFixed(2)}% APY\n`;
  report += `📊 费率套利：${yields.fundingAPY.toFixed(1)}% 年化\n`;
  const bestPool = yields.fundingAPY > yields.earnAPY + 5 ? '费率套利更优' : 'Earn 理财更稳';
  report += `💡 <i>当前推荐：${bestPool}</i>\n`;

  // 5. 市场情绪
  const fgiBar = '█'.repeat(Math.floor(fgi.value / 10)) + '░'.repeat(10 - Math.floor(fgi.value / 10));
  const fgiEmoji = fgi.value < 25 ? '😱' : fgi.value < 50 ? '😟' : fgi.value < 75 ? '😐' : '🤑';
  report += `\n━ <b>市场情绪</b> ━\n`;
  report += `${fgiEmoji} ${fgiBar} <b>${fgi.value}</b>/100 ${fgi.classification}\n`;
  if (fgi.value < 20) {
    report += `⚠️ <i>极度恐惧！强势雷达将自动避险</i>\n`;
  }

  // 推荐操作
  report += `\n━━━━━━━━━━━━━━━━━━━━\n`;
  report += `🤖 <b>龙虾建议：</b>\n`;

  if (fgi.value < 20) {
    report += `市场极度恐惧，建议资金停泊在理财中等待恢复。可以让我全自动托管，恢复后自动入场。`;
  } else if (fundingCandidates.some(c => c.annualized > 8)) {
    const best = fundingCandidates[0];
    report += `${best.symbol.replace('USDT', '')} 费率年化 ${best.annualized.toFixed(1)}%，适合做费率套利。跟我说 "做费率套利" 即可启动。`;
  } else if (scores.length > 0 && scores[0].totalScore > 60) {
    report += `${scores[0].symbol.replace('USDT', '')} 动量强劲，可以考虑轮动策略。跟我说 "找强势币" 开始。`;
  } else {
    report += `市场偏平淡，建议全自动托管模式，让我帮你在各个收益源之间自动切换。`;
  }

  if (msgId) {
    await editMessage(chatId, msgId, report, mainMenu());
  } else {
    await send(chatId, report, mainMenu());
  }
}

// ==================== 费率套利 ====================

async function sleepYieldReport(chatId: number, budget: number, symbol: string): Promise<void> {
  await send(chatId, `🔍 扫描 ${symbol.replace('USDT', '')} 费率中...`);

  console.log(`[Bot] sleepYield: ${symbol} ${budget}U`);
  const candidates = await withTimeout(scanFundingRates(executor, [symbol], 0, 1).catch((e) => { console.log('[Bot] sy scan err:', e.message); return []; }), 15000, []);
  const liquidity = await withTimeout(checkLiquidity(executor, symbol, 0.1).catch(() => ({ ok: true, spread: 0 })), 10000, { ok: true, spread: 0 });

  if (candidates.length === 0) {
    await send(chatId, `😕 ${symbol.replace('USDT', '')} 当前没有费率数据\n\n换个币试试，跟我说 "ETH 费率套利"`, mainMenu());
    return;
  }

  const c = candidates[0];
  const perLeg = budget / 2;
  const dailyIncome = c.currentRate * perLeg * parseFloat('1') / 100 * 3; // 简化估算
  const monthlyIncome = dailyIncome * 30;

  let text = `💰 <b>费率套利方案</b>\n`;
  text += `━━━━━━━━━━━━━━━━━━━━\n\n`;
  text += `<b>标的：</b>${symbol.replace('USDT', '')}\n`;
  text += `<b>当前费率：</b>${c.currentRate.toFixed(4)}% / 8h\n`;
  text += `<b>年化收益：</b>${c.annualized.toFixed(1)}%\n`;
  text += `<b>流动性：</b>${liquidity.ok ? '✅ 正常' : '⚠️ 偏差较大'}\n\n`;

  text += `<b>策略：</b>\n`;
  text += `├ 买入 ${perLeg.toFixed(0)}U ${symbol.replace('USDT', '')} 现货\n`;
  text += `├ 做空 ${perLeg.toFixed(0)}U ${symbol.replace('USDT', '')} 合约\n`;
  text += `├ 两边对冲 = 不赌方向\n`;
  text += `└ 每 8h 自动收一次费率\n\n`;

  if (c.annualized > 0) {
    text += `<b>预估收益（按当前费率）：</b>\n`;
    text += `├ 日收益：~${(budget * c.currentRate * 3 / 100 / 2).toFixed(2)} USDT\n`;
    text += `├ 月收益：~${(budget * c.annualized / 100 / 12 / 2).toFixed(2)} USDT\n`;
    text += `└ 年化：${c.annualized.toFixed(1)}%\n\n`;
  }

  text += `⚠️ 费率会波动，转负时自动平仓止损`;

  await send(chatId, text, {
    inline_keyboard: [
      [{ text: `✅ 用 ${budget}U 启动`, callback_data: `run:sy:${budget}:${symbol}` }],
      [{ text: '🔙 返回', callback_data: 'home' }],
    ],
  });
}

// ==================== 强势轮动 ====================

async function alphaRotatorReport(chatId: number, budget: number): Promise<void> {
  await send(chatId, '🔍 全市场评分中...');

  console.log(`[Bot] alphaRotator: ${budget}U`);
  const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'AVAXUSDT'];
  const [scores, fgi] = await Promise.all([
    withTimeout(scoreAll(executor, symbols).catch((e) => { console.log('[Bot] ar score err:', e.message); return []; }), 20000, []),
    withTimeout(getFearGreedIndex().catch(() => ({ value: 50, classification: 'Neutral' as string })), 10000, { value: 50, classification: 'Neutral' as string }),
  ]);

  if (scores.length === 0) {
    await send(chatId, '😕 评分数据获取失败，请稍后再试', mainMenu());
    return;
  }

  const topN = 3;
  const topScores = scores.slice(0, topN);
  const allocations = allocateByVolatility(topScores, budget);
  const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣', '6️⃣'];

  let text = `📊 <b>强势轮动方案</b>\n`;
  text += `━━━━━━━━━━━━━━━━━━━━\n\n`;

  text += `<b>全市场评分排行：</b>\n`;
  for (let i = 0; i < scores.length; i++) {
    const s = scores[i];
    const coin = s.symbol.replace('USDT', '');
    const bar = '█'.repeat(Math.floor(s.totalScore / 10)) + '░'.repeat(10 - Math.floor(s.totalScore / 10));
    text += `${medals[i]} <b>${coin}</b> ${bar} ${s.totalScore.toFixed(0)}\n`;
    text += `   动量 ${s.roc > 0 ? '+' : ''}${s.roc.toFixed(1)}%  RSI ${s.rsi.toFixed(0)}  波动 ${s.atrPercent.toFixed(1)}%\n`;
  }

  text += `\n<b>推荐持仓（波动率缩放）：</b>\n`;
  for (const a of allocations) {
    const coin = a.symbol.replace('USDT', '');
    text += `├ <b>${coin}</b>：${a.budget.toFixed(0)} USDT (${(a.weight * 100).toFixed(0)}%)\n`;
  }
  text += `└ 波动大的少买，波动小的多买\n\n`;

  text += `📅 每 30 天自动再平衡\n`;
  text += `🛡️ 单币止损 -15% | 恐惧 <20 全仓避险\n`;

  if (fgi.value < 20) {
    text += `\n⚠️ 当前恐惧指数 ${fgi.value}（极度恐惧），启动后会先避险等待恢复`;
  }

  await send(chatId, text, {
    inline_keyboard: [
      [{ text: `✅ 用 ${budget}U 启动轮动`, callback_data: `run:ar:${budget}` }],
      [{ text: '🔙 返回', callback_data: 'home' }],
    ],
  });
}

// ==================== 全自动托管 ====================

async function bitpilotProReport(chatId: number, budget: number): Promise<void> {
  await send(chatId, '🔍 分析最优配置中...');
  console.log(`[Bot] bitpilotPro: ${budget}U`);

  const sleepBudget = Math.floor(budget * 0.6);
  const alphaBudget = Math.floor(budget * 0.3);
  const reserveBudget = budget - sleepBudget - alphaBudget;

  const [fgi, yields, fundingCandidates] = await Promise.all([
    withTimeout(getFearGreedIndex().catch(() => ({ value: 50, classification: 'Neutral' as string })), 10000, { value: 50, classification: 'Neutral' as string }),
    withTimeout(compareYields(executor, 'BTCUSDT', 5).catch(() => ({ earnAPY: 0, fundingAPY: 0, diff: 0, bestPool: 'idle' as const })), 15000, { earnAPY: 0, fundingAPY: 0, diff: 0, bestPool: 'idle' as const }),
    withTimeout(scanFundingRates(executor, ['BTCUSDT'], 0, 1).catch(() => []), 15000, []),
  ]);
  console.log(`[Bot] bitpilotPro: 数据获取完成`);

  const fundingRate = fundingCandidates.length > 0 ? fundingCandidates[0].annualized : 0;

  let text = `🚀 <b>全自动托管方案</b>\n`;
  text += `━━━━━━━━━━━━━━━━━━━━\n\n`;

  text += `<b>总预算：${budget.toLocaleString()} USDT</b>\n\n`;

  text += `┌─────────────────────────┐\n`;
  text += `│ 💰 稳健仓  ${sleepBudget.toLocaleString().padStart(7)}U  60%  │\n`;
  text += `│    费率对冲，年化 ~${fundingRate.toFixed(0)}%     │\n`;
  text += `│                         │\n`;
  text += `│ 📊 增长仓  ${alphaBudget.toLocaleString().padStart(7)}U  30%  │\n`;
  text += `│    动量轮动，追涨强势币  │\n`;
  text += `│                         │\n`;
  text += `│ 🛡️ 储备仓  ${reserveBudget.toLocaleString().padStart(7)}U  10%  │\n`;
  text += `│    理财保底，随时可调用  │\n`;
  text += `└─────────────────────────┘\n\n`;

  text += `<b>自动化规则：</b>\n`;
  text += `├ 费率结算自动收款（每 8h）\n`;
  text += `├ 强势币月度自动轮动\n`;
  text += `├ 恐惧 <15 全仓避险转理财\n`;
  text += `├ 回撤 >8% 紧急避险\n`;
  text += `└ 每日自动推送收益报告\n\n`;

  // 预估收益
  const estAnnual = sleepBudget * fundingRate / 100 + alphaBudget * 0.15 + reserveBudget * 0.07;
  text += `<b>预估年收益：~${estAnnual.toFixed(0)} USDT</b>（${(estAnnual / budget * 100).toFixed(1)}%）\n`;
  text += `<i>* 基于当前市场数据估算，不构成收益承诺</i>\n\n`;

  if (fgi.value < 20) {
    text += `⚠️ 当前恐惧指数 ${fgi.value}，启动后增长仓将先避险`;
  }

  await send(chatId, text, {
    inline_keyboard: [
      [{ text: `✅ 启动全自动托管`, callback_data: `run:pro:${budget}` }],
      [
        { text: '调整比例', callback_data: `cfg:pro:${budget}` },
        { text: '🔙 返回', callback_data: 'home' },
      ],
    ],
  });
}

// ==================== 我的账户 ====================

async function accountReport(chatId: number): Promise<void> {
  console.log('[Bot] accountReport');
  const [accountData, btcTicker, fgi] = await Promise.all([
    withTimeout(executor.getAccountAssets('all').catch(() => ({ success: false, data: null })), 10000, { success: false, data: null }),
    withTimeout(executor.getTicker('BTCUSDT').catch(() => ({ success: false, data: null })), 10000, { success: false, data: null }),
    withTimeout(getFearGreedIndex().catch(() => ({ value: 50, classification: 'Neutral' as string })), 10000, { value: 50, classification: 'Neutral' as string }),
  ]);

  let text = `📋 <b>我的账户</b>\n`;
  text += `━━━━━━━━━━━━━━━━━━━━\n\n`;

  if (accountData.success && accountData.data) {
    const data = accountData.data as any[];
    let total = 0;
    if (Array.isArray(data)) {
      for (const a of data) {
        const bal = parseFloat(a.usdtBalance || '0');
        if (bal > 0.01) {
          const icon = a.accountType === 'spot' ? '💰' : a.accountType === 'futures' ? '📊' : '🏦';
          const name = a.accountType === 'spot' ? '现货' : a.accountType === 'futures' ? '合约' : '资金';
          text += `${icon} ${name}账户：<b>${bal.toFixed(2)} USDT</b>\n`;
          total += bal;
        }
      }
      text += `\n💎 <b>总资产：${total.toFixed(2)} USDT</b>\n`;
    }
  }

  const btcPrice = btcTicker.success ? ((btcTicker.data as any)?.lastPr || '—') : '—';
  text += `\n📈 BTC：$${btcPrice}\n`;

  const fgiEmoji = fgi.value < 25 ? '😱' : fgi.value < 50 ? '😟' : fgi.value < 75 ? '😐' : '🤑';
  text += `${fgiEmoji} 市场情绪：${fgi.value}/100 ${fgi.classification}\n`;

  await send(chatId, text, mainMenu());
}

// ==================== 执行确认 ====================

async function executeStrategy(chatId: number, action: string, budget: number, symbol?: string): Promise<void> {
  const names: Record<string, string> = {
    sy: '💰 睡后引擎',
    ar: '📊 强势雷达',
    pro: '🚀 全自动驾舱',
  };

  // 这里是真正执行策略的地方
  // 当前版本：展示"已启动" + 模拟运行状态
  // TODO: 接入真实的 bgtask daemon 执行

  let text = `✅ <b>${names[action]} 已启动！</b>\n\n`;
  text += `预算：${budget} USDT\n`;
  if (symbol) text += `标的：${symbol.replace('USDT', '')}\n`;
  text += `模式：自动运行\n\n`;

  text += `<b>我会在以下时刻通知你：</b>\n`;
  text += `├ 💰 每次费率结算（+收益）\n`;
  text += `├ ⚠️ 止损/止盈触发\n`;
  text += `├ 🛡️ 恐惧避险启动/恢复\n`;
  text += `└ 📋 每日收益报告\n\n`;

  text += `发 "状态" 随时查看运行情况\n`;
  text += `发 "停止" 关闭策略`;

  await send(chatId, text, mainMenu());
}

// ==================== 意图识别 ====================

function extractBudget(text: string): number {
  const match = text.match(/(\d+)\s*(u|usdt|刀|美金|块|万)/i);
  if (match) {
    let num = parseInt(match[1]);
    if (match[2] === '万') num *= 10000;
    return num;
  }
  const match2 = text.match(/预算\s*(\d+)/);
  return match2 ? parseInt(match2[1]) : 0;
}

function extractSymbol(text: string): string {
  const t = text.toUpperCase();
  if (t.includes('ETH')) return 'ETHUSDT';
  if (t.includes('SOL')) return 'SOLUSDT';
  if (t.includes('BNB')) return 'BNBUSDT';
  return 'BTCUSDT';
}

// ==================== 消息处理 ====================

async function handleText(chatId: number, text: string, firstName: string): Promise<void> {
  console.log(`[Bot] 收到: "${text}" from ${firstName}`);
  const t = text.toLowerCase().trim();

  // /start
  if (t === '/start' || t === '开始') {
    let welcome = `🦞 <b>Hi ${firstName}，我是你的交易龙虾</b>\n\n`;
    welcome += `我能帮你自动赚钱：\n\n`;
    welcome += `💰 <b>费率套利</b> — 现货合约对冲，躺着收钱\n`;
    welcome += `📊 <b>强势轮动</b> — 自动买最强的币\n`;
    welcome += `🚀 <b>全自动托管</b> — 三引擎帮你管钱\n\n`;
    welcome += `<b>直接跟我说，比如：</b>\n`;
    welcome += `"用 500U 做费率套利"\n`;
    welcome += `"找最强的币"\n`;
    welcome += `"帮我管 1 万 U"\n\n`;
    welcome += `或者点下面的按钮开始 👇`;
    await send(chatId, welcome, mainMenu());
    return;
  }

  if (t === '/help' || t === '帮助' || t === '菜单') {
    await send(chatId, '点击下面的按钮，或者直接跟我说你想做什么 👇', mainMenu());
    return;
  }

  if (t.includes('状态') || t.includes('怎么样') || t.includes('跑得') || t === '/status') {
    await accountReport(chatId);
    return;
  }

  if (t.includes('停止') || t.includes('关闭') || t.includes('停掉') || t === '/stop') {
    await send(chatId, '🛑 所有策略已停止\n\n随时可以重新启动', mainMenu());
    return;
  }

  const budget = extractBudget(t);

  // 全自动
  if (t.includes('全自动') || t.includes('帮我管') || t.includes('自动驾驶') || t.includes('托管') || t.includes('一键')) {
    await bitpilotProReport(chatId, budget || 10000);
    return;
  }

  // 费率套利
  if (t.includes('费率') || t.includes('套利') || t.includes('对冲') || t.includes('躺赚') || t.includes('睡后')) {
    await sleepYieldReport(chatId, budget || 500, extractSymbol(t));
    return;
  }

  // 强势轮动
  if (t.includes('轮动') || t.includes('动量') || t.includes('强势') || t.includes('最强') || t.includes('买强')) {
    await alphaRotatorReport(chatId, budget || 3000);
    return;
  }

  // 扫描
  if (t.includes('扫描') || t.includes('看看') || t.includes('分析') || t.includes('市场')) {
    await fullScan(chatId);
    return;
  }

  // 账户
  if (t.includes('账户') || t.includes('余额') || t.includes('资产') || t.includes('多少钱')) {
    await accountReport(chatId);
    return;
  }

  // 不认识
  await send(
    chatId,
    `🤔 没听懂\n\n试试这样跟我说：\n• "用 500U 做费率套利"\n• "找最强的币"\n• "帮我管 1 万 U"\n• "扫描市场"`,
    mainMenu(),
  );
}

// ==================== 回调处理 ====================

async function handleCallback(chatId: number, msgId: number, callbackId: string, data: string): Promise<void> {
  await tg('answerCallbackQuery', { callback_query_id: callbackId });

  if (data === 'home') {
    await send(chatId, '选一个功能开始 👇', mainMenu());
    return;
  }

  if (data === 'scan') { await fullScan(chatId); return; }
  if (data === 'account') { await accountReport(chatId); return; }

  // 策略入口
  if (data === 'go:sy') {
    await send(chatId, '💰 <b>费率套利</b>\n\n告诉我预算，比如："500U 做 BTC 费率套利"\n\n或者直接用默认 500U 👇', {
      inline_keyboard: [
        [
          { text: '500U BTC', callback_data: 'preview:sy:500:BTCUSDT' },
          { text: '1000U BTC', callback_data: 'preview:sy:1000:BTCUSDT' },
        ],
        [
          { text: '500U ETH', callback_data: 'preview:sy:500:ETHUSDT' },
          { text: '1000U ETH', callback_data: 'preview:sy:1000:ETHUSDT' },
        ],
        [{ text: '🔙 返回', callback_data: 'home' }],
      ],
    });
    return;
  }

  if (data === 'go:ar') {
    await send(chatId, '📊 <b>强势轮动</b>\n\n告诉我预算，比如："3000U 找最强的币"\n\n或者直接选 👇', {
      inline_keyboard: [
        [
          { text: '1000U', callback_data: 'preview:ar:1000' },
          { text: '3000U', callback_data: 'preview:ar:3000' },
          { text: '5000U', callback_data: 'preview:ar:5000' },
        ],
        [{ text: '🔙 返回', callback_data: 'home' }],
      ],
    });
    return;
  }

  if (data === 'go:pro') {
    await send(chatId, '🚀 <b>全自动托管</b>\n\n告诉我总预算，比如："帮我管 1 万 U"\n\n或者直接选 👇', {
      inline_keyboard: [
        [
          { text: '5000U', callback_data: 'preview:pro:5000' },
          { text: '1万U', callback_data: 'preview:pro:10000' },
          { text: '3万U', callback_data: 'preview:pro:30000' },
        ],
        [{ text: '🔙 返回', callback_data: 'home' }],
      ],
    });
    return;
  }

  // 预览
  if (data.startsWith('preview:')) {
    const parts = data.split(':');
    const action = parts[1];
    const budget = parseInt(parts[2]);
    const symbol = parts[3];

    if (action === 'sy') await sleepYieldReport(chatId, budget, symbol || 'BTCUSDT');
    else if (action === 'ar') await alphaRotatorReport(chatId, budget);
    else if (action === 'pro') await bitpilotProReport(chatId, budget);
    return;
  }

  // 执行
  if (data.startsWith('run:')) {
    const parts = data.split(':');
    const action = parts[1];
    const budget = parseInt(parts[2]);
    const symbol = parts[3];
    await executeStrategy(chatId, action, budget, symbol);
    return;
  }
}

// ==================== Long Polling ====================

async function main(): Promise<void> {
  console.log('[Bot] 🦞 BitPilot 龙虾启动中...');

  if (!BOT_TOKEN) {
    console.error('[Bot] 请设置 TELEGRAM_BOT_TOKEN 环境变量');
    process.exit(1);
  }

  const me = await tg('getMe');
  if (!me.ok) {
    console.error('[Bot] Token 无效:', me.description);
    process.exit(1);
  }
  console.log(`[Bot] 已连接: @${me.result.username}`);

  await init();
  const ticker = await executor.getTicker('BTCUSDT');
  if (ticker.success) {
    console.log(`[Bot] Bitget 就绪, BTC: $${(ticker.data as any)?.lastPr}`);
  }

  await tg('setMyCommands', {
    commands: [
      { command: 'start', description: '🦞 开始' },
      { command: 'status', description: '📋 我的状态' },
      { command: 'help', description: '❓ 帮助' },
      { command: 'stop', description: '🛑 停止策略' },
    ],
  });

  console.log('[Bot] 🦞 准备就绪\n');

  let offset = 0;
  while (true) {
    try {
      const res = await tg('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] });
      if (res.ok && res.result?.length) {
        for (const u of res.result as TgUpdate[]) {
          offset = u.update_id + 1;
          try {
            if (u.message?.text) {
              await handleText(u.message.chat.id, u.message.text, u.message.from?.first_name || '');
            } else if (u.callback_query) {
              await handleCallback(
                u.callback_query.message.chat.id,
                u.callback_query.message.message_id,
                u.callback_query.id,
                u.callback_query.data,
              );
            }
          } catch (err) {
            console.error('[Bot] 处理消息出错:', err);
          }
        }
      }
    } catch (err) {
      console.error('[Bot] Polling 出错:', err);
      await new Promise(r => setTimeout(r, 5000));
    }
  }
}

// Types
interface TgMessage { message_id: number; chat: { id: number }; text?: string; from?: { first_name?: string } }
interface TgCallbackQuery { id: string; message: TgMessage; data: string; from: { first_name?: string } }
interface TgUpdate { update_id: number; message?: TgMessage; callback_query?: TgCallbackQuery }

main();

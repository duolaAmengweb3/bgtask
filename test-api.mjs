/**
 * API 集成测试脚本
 * 使用真实 API Key 验证各模块调用
 */
import { loadConfig, buildTools, BitgetRestClient } from 'bitget-core';

const config = loadConfig({ readOnly: false, modules: 'spot,futures,account,earn,convert' });
const client = new BitgetRestClient(config);
const toolList = buildTools(config);
const tools = new Map();
for (const t of toolList) tools.set(t.name, t);

console.log(`已加载 ${tools.size} 个工具: ${[...tools.keys()].join(', ')}`);

let passed = 0;
let failed = 0;

async function callTool(name, params = {}) {
  const tool = tools.get(name);
  if (!tool) throw new Error(`工具 ${name} 不存在`);
  const result = await tool.handler(params, { config, client });
  // bitget-core 返回 { endpoint, requestTime, data } 包装
  return result?.data !== undefined ? result.data : result;
}

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err) {
    console.log(`  ❌ ${name}: ${err.message || err}`);
    failed++;
  }
}

// ===== Spot =====
console.log('\n--- Spot 模块 ---');

await test('spot_get_ticker(BTCUSDT)', async () => {
  const data = await callTool('spot_get_ticker', { symbol: 'BTCUSDT' });
  const arr = Array.isArray(data) ? data : [data];
  const btc = arr.find(t => t.symbol === 'BTCUSDT') || arr[0];
  if (!btc?.lastPr) throw new Error('无价格: ' + JSON.stringify(data).slice(0, 100));
  console.log(`      BTC 价格: ${btc.lastPr} USDT`);
});

await test('spot_get_depth(BTCUSDT)', async () => {
  const data = await callTool('spot_get_depth', { symbol: 'BTCUSDT', limit: '5' });
  if (!data?.asks?.length) throw new Error('无深度: ' + JSON.stringify(data).slice(0, 100));
  const spread = ((parseFloat(data.asks[0][0]) - parseFloat(data.bids[0][0])) / parseFloat(data.bids[0][0]) * 100);
  console.log(`      价差: ${spread.toFixed(4)}%`);
});

// ===== Futures =====
console.log('\n--- Futures 模块 ---');

await test('futures_get_ticker(BTCUSDT)', async () => {
  const data = await callTool('futures_get_ticker', { productType: 'USDT-FUTURES', symbol: 'BTCUSDT' });
  const arr = Array.isArray(data) ? data : [data];
  const btc = arr.find(t => t.symbol === 'BTCUSDT') || arr[0];
  console.log(`      合约价格: ${btc?.lastPr || btc?.last || JSON.stringify(btc).slice(0, 80)}`);
});

await test('futures_get_funding_rate(current)', async () => {
  const data = await callTool('futures_get_funding_rate', { productType: 'USDT-FUTURES', symbol: 'BTCUSDT' });
  // 可能是 { fundingRate, fundingTime } 或包含在数组中
  const rate = data?.fundingRate || (Array.isArray(data) ? data[0]?.fundingRate : null);
  if (!rate && rate !== '0') {
    // 如果 current 不可用, 检查返回什么
    console.log(`      返回数据: ${JSON.stringify(data).slice(0, 150)}`);
    // 不 throw，可能是返回了 nextFundingTime 等
  } else {
    const annualized = parseFloat(rate) * 3 * 365 * 100;
    console.log(`      费率: ${(parseFloat(rate)*100).toFixed(4)}%/8h (年化 ${annualized.toFixed(1)}%)`);
  }
});

await test('futures_get_funding_rate(history)', async () => {
  const data = await callTool('futures_get_funding_rate', { productType: 'USDT-FUTURES', symbol: 'BTCUSDT', history: true });
  const list = Array.isArray(data) ? data : data?.list || [];
  if (list.length === 0) throw new Error('无历史: ' + JSON.stringify(data).slice(0, 150));
  console.log(`      条数: ${list.length}, 最近费率: ${list[0]?.fundingRate}`);
});

await test('futures_get_candles(1day)', async () => {
  const data = await callTool('futures_get_candles', { productType: 'USDT-FUTURES', symbol: 'BTCUSDT', granularity: '1day', limit: '5' });
  const arr = Array.isArray(data) ? data : [];
  if (arr.length === 0) throw new Error('无K线: ' + JSON.stringify(data).slice(0, 100));
  console.log(`      K线 ${arr.length} 条, 最新收盘: ${arr[arr.length-1]?.[4] || arr[0]?.[4]}`);
});

await test('futures_get_open_interest', async () => {
  const data = await callTool('futures_get_open_interest', { productType: 'USDT-FUTURES', symbol: 'BTCUSDT' });
  console.log(`      OI: ${JSON.stringify(data).slice(0, 100)}`);
});

// ===== Account =====
console.log('\n--- Account 模块 ---');

await test('get_account_assets(spot)', async () => {
  const data = await callTool('get_account_assets', { accountType: 'spot' });
  const arr = Array.isArray(data) ? data : [];
  const usdt = arr.find(a => a.coin === 'USDT');
  console.log(`      USDT 可用: ${usdt?.available || '0'}`);
});

await test('get_account_assets(all)', async () => {
  const data = await callTool('get_account_assets', { accountType: 'all' });
  console.log(`      数据: ${JSON.stringify(data).slice(0, 150)}`);
});

await test('transfer 验证(不执行)', async () => {
  // 只验证工具存在
  if (!tools.has('transfer')) throw new Error('transfer 工具不存在');
  console.log(`      工具存在: ✓`);
});

// ===== Earn =====
console.log('\n--- Earn 模块 ---');

await test('earn_get_products', async () => {
  const data = await callTool('earn_get_products', { coin: 'USDT' });
  const arr = Array.isArray(data) ? data : [];
  if (arr.length === 0) throw new Error('无 Earn 产品 (可能未开通)');
  console.log(`      产品数: ${arr.length}, APY: ${arr[0]?.apy || arr[0]?.annualInterestRate}`);
});

// ===== External =====
console.log('\n--- 外部数据 ---');

await test('Fear & Greed Index', async () => {
  const res = await fetch('https://api.alternative.me/fng/?limit=1');
  const json = await res.json();
  console.log(`      指数: ${json.data[0].value} (${json.data[0].value_classification})`);
});

// ===== Summary =====
console.log(`\n${'='.repeat(50)}`);
console.log(`✅ 通过: ${passed}  ❌ 失败: ${failed}  总计: ${passed + failed}`);
console.log(`${'='.repeat(50)}`);
process.exit(failed > 0 ? 1 : 0);

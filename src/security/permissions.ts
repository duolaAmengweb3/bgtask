const DANGER_TOOLS = new Set([
  'withdraw', 'cancel_withdrawal',
  'manage_subaccounts', 'broker_manage_subaccounts',
  'broker_manage_apikeys',
]);

const CONFIG_TOOLS = new Set([
  'futures_set_leverage', 'futures_update_config',
  'margin_borrow', 'margin_repay',
]);

const TRADE_TOOLS = new Set([
  'spot_place_order', 'spot_modify_order',
  'spot_place_plan_order',
  'futures_place_order',
  'margin_place_order',
  'copy_place_order', 'copy_close_position',
  'convert_execute',
  'earn_subscribe_redeem',
]);

export function getPermissionLevel(tool: string): 'READ' | 'TRADE' | 'CONFIG' | 'DANGER' {
  if (DANGER_TOOLS.has(tool)) return 'DANGER';
  if (CONFIG_TOOLS.has(tool)) return 'CONFIG';
  if (TRADE_TOOLS.has(tool)) return 'TRADE';
  return 'READ';
}

export function isDangerTool(tool: string): boolean {
  return DANGER_TOOLS.has(tool);
}

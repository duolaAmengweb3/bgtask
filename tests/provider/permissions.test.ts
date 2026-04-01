import { describe, it, expect } from 'vitest';
import { getPermissionLevel, isDangerTool } from '../../src/security/permissions.js';

describe('Permissions', () => {
  it('withdraw 是 DANGER 级别', () => {
    expect(getPermissionLevel('withdraw')).toBe('DANGER');
    expect(isDangerTool('withdraw')).toBe(true);
  });

  it('spot_place_order 是 TRADE 级别', () => {
    expect(getPermissionLevel('spot_place_order')).toBe('TRADE');
  });

  it('futures_set_leverage 是 CONFIG 级别', () => {
    expect(getPermissionLevel('futures_set_leverage')).toBe('CONFIG');
  });

  it('spot_get_ticker 是 READ 级别', () => {
    expect(getPermissionLevel('spot_get_ticker')).toBe('READ');
  });

  it('未知工具默认 READ', () => {
    expect(getPermissionLevel('unknown_tool')).toBe('READ');
  });

  it('所有 DANGER 工具都被正确标记', () => {
    const dangerTools = [
      'withdraw', 'cancel_withdrawal',
      'manage_subaccounts', 'broker_manage_subaccounts',
      'broker_manage_apikeys',
    ];
    for (const tool of dangerTools) {
      expect(isDangerTool(tool)).toBe(true);
    }
  });
});

import { describe, it, expect } from 'vitest';
import { getEmoji } from '../../src/notify/notifier.js';

describe('getEmoji', () => {
  it('已知事件返回对应 emoji', () => {
    expect(getEmoji('entry')).toBe('🟢');
    expect(getEmoji('exit')).toBe('🔴');
    expect(getEmoji('global_shelter')).toBe('🚨');
    expect(getEmoji('funding_settled')).toBe('💰');
    expect(getEmoji('opportunity')).toBe('🎯');
  });

  it('未知事件返回默认 emoji', () => {
    expect(getEmoji('unknown_event')).toBe('📌');
  });
});

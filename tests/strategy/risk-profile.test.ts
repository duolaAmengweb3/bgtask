import { describe, it, expect } from 'vitest';
import { RISK_PROFILES } from '../../src/strategy/risk-profile.js';

describe('RiskProfiles', () => {
  it('包含三个预设档位', () => {
    expect(Object.keys(RISK_PROFILES)).toEqual(['conservative', 'balanced', 'aggressive']);
  });

  it('稳健档的杠杆上限不超过 5', () => {
    expect(RISK_PROFILES.conservative.maxLeverage).toBeLessThanOrEqual(5);
  });

  it('激进档的单笔上限高于稳健档', () => {
    expect(RISK_PROFILES.aggressive.maxPositionPercent)
      .toBeGreaterThan(RISK_PROFILES.conservative.maxPositionPercent);
  });

  it('稳健档要求仓位检查', () => {
    expect(RISK_PROFILES.conservative.requirePositionCheck).toBe(true);
  });

  it('所有档位的确认阈值为正数', () => {
    for (const profile of Object.values(RISK_PROFILES)) {
      expect(profile.confirmThresholdUsdt).toBeGreaterThan(0);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { AccrualEngine, MODE, isMode } from '../src/core/accrual.ts';

describe('AccrualEngine', () => {
  it('computes 3:1 credit in kiwi mode', () => {
    expect(AccrualEngine.calculateCredit(MODE.KIWI, 90)).toBeCloseTo(30);
  });

  it('computes 2:1 credit in strawberry mode', () => {
    expect(AccrualEngine.calculateCredit(MODE.STRAWBERRY, 90)).toBeCloseTo(45);
  });

  it('returns 0 for non-positive or non-finite durations', () => {
    expect(AccrualEngine.calculateCredit(MODE.KIWI, 0)).toBe(0);
    expect(AccrualEngine.calculateCredit(MODE.KIWI, -60)).toBe(0);
    expect(AccrualEngine.calculateCredit(MODE.STRAWBERRY, Number.NaN)).toBe(0);
    expect(AccrualEngine.calculateCredit(MODE.STRAWBERRY, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('validates mode values via isMode', () => {
    expect(isMode('kiwi')).toBe(true);
    expect(isMode('strawberry')).toBe(true);
    expect(isMode('apple')).toBe(false);
    expect(isMode(null)).toBe(false);
  });
});

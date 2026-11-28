import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccrualEngine } from '../src/core/accrual.ts';
import { STORAGE_KEYS } from '../src/core/storage.ts';
import { MODE, STATUS, Store, type AppState } from '../src/core/store.ts';

describe('Store', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('clamps corrupted or overflowing persisted breakCredit', () => {
    localStorage.setItem(STORAGE_KEYS.BREAK_CREDIT, '999999');
    localStorage.setItem(STORAGE_KEYS.MODE, 'invalid-mode');
    const store = new Store();
    expect(store.getState().breakCredit).toBe(AccrualEngine.MAX_CREDIT);
    expect(store.getState().mode).toBe(MODE.KIWI);

    localStorage.setItem(STORAGE_KEYS.BREAK_CREDIT, '-6600');
    const storeNegative = new Store();
    expect(storeNegative.getState().breakCredit).toBe(AccrualEngine.MIN_CREDIT);

    localStorage.setItem(STORAGE_KEYS.BREAK_CREDIT, 'NaN');
    const storeNaN = new Store();
    expect(storeNaN.getState().breakCredit).toBe(0);
  });

  it('does not write localStorage or notify listeners on IDLE TICK', () => {
    const store = new Store();
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const listener = vi.fn();
    store.subscribe(listener);

    expect(listener).toHaveBeenCalledTimes(1);
    store.dispatch('TICK', undefined, 10_000);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(setItemSpy).not.toHaveBeenCalled();

    setItemSpy.mockRestore();
  });

  it('flushes exact work time on transitions and does not emit duplicate sessions', () => {
    const store = new Store();
    const states: AppState[] = [];
    store.subscribe((s) => states.push(s));

    // Work 180s in kiwi -> earns 60s credit
    store.dispatch('START_WORK', undefined, 1_000_000);
    store.dispatch('START_BREAK', undefined, 1_180_000);

    const breakState = store.getState();
    expect(breakState.status).toBe(STATUS.BREAK);
    expect(breakState.workTime).toBeCloseTo(180);
    expect(breakState.breakCredit).toBeCloseTo(60);

    // Take 40s break, then return to work -> completedCycle emitted once
    store.dispatch('START_WORK', undefined, 1_220_000);

    const cycleStates = states.filter((s) => s.completedCycle !== null);
    expect(cycleStates).toHaveLength(1);
    const cycle = cycleStates[0]!.completedCycle!;
    expect(cycle.duration).toBeCloseTo(180);
    expect(cycle.earnedCredit).toBeCloseTo(60);
    expect(cycle.returnedOnTime).toBe(true);
    expect(cycle.returnedEarly).toBe(true);
    expect(cycle.fromBreak).toBe(true);
    expect(cycle.mode).toBe(MODE.KIWI);

    // Transient completedCycle must be cleared afterward
    expect(store.getState().completedCycle).toBeNull();

    // Immediately stopping second session with 0s work must NOT re-emit first session's duration
    store.dispatch('STOP', undefined, 1_220_000);
    const allCycles = states.filter((s) => s.completedCycle !== null);
    expect(allCycles).toHaveLength(2);
    expect(allCycles[1]!.completedCycle!.duration).toBe(0);
    expect(store.getState().workTime).toBe(0);
  });

  it('tracks break debt, breakEndedAlert once, and preserves workMode when mode changes during break', () => {
    const store = new Store();
    const alerts: boolean[] = [];
    const cycles: NonNullable<AppState['completedCycle']>[] = [];
    store.subscribe((s) => {
      if (s.breakEndedAlert) alerts.push(true);
      if (s.completedCycle) cycles.push(s.completedCycle);
    });

    store.dispatch('START_WORK', undefined, 10_000);
    // Work 300s in kiwi -> 100s credit
    store.dispatch('START_BREAK', undefined, 310_000);
    // Switch mode during break to strawberry (should NOT overwrite the finished work session mode)
    store.dispatch('SET_MODE', MODE.STRAWBERRY, 320_000);

    // Tick past break end (120s into break -> -20s debt)
    store.dispatch('TICK', undefined, 430_000);
    expect(alerts).toHaveLength(1);
    expect(store.getState().breakEndedAlert).toBe(false);
    expect(store.getState().breakCredit).toBeCloseTo(-20);

    // Further negative tick does not re-trigger alert
    store.dispatch('TICK', undefined, 440_000);
    expect(alerts).toHaveLength(1);

    // Stop from break in debt
    store.dispatch('STOP', undefined, 440_000);
    expect(cycles).toHaveLength(1);
    expect(cycles[0]!.mode).toBe(MODE.KIWI);
    expect(cycles[0]!.fromBreak).toBe(true);
    expect(cycles[0]!.returnedOnTime).toBe(false);
    expect(cycles[0]!.returnedEarly).toBe(false);
  });

  it('ignores backward clock jumps without subtracting time or credit', () => {
    const store = new Store();
    store.dispatch('START_WORK', undefined, 100_000);
    store.dispatch('TICK', undefined, 160_000); // +60s work, +20s credit

    store.dispatch('TICK', undefined, 150_000); // Clock jumped backwards by 10s
    expect(store.getState().workTime).toBeCloseTo(60);
    expect(store.getState().breakCredit).toBeCloseTo(20);
  });

  it('flushes work at previous mode rate when switching mode mid-work', () => {
    const store = new Store();
    store.dispatch('START_WORK', undefined, 0);
    // 60s in kiwi = 20s credit; switch to strawberry at 60s
    store.dispatch('SET_MODE', MODE.STRAWBERRY, 60_000);
    // 60s in strawberry = 30s credit; total = 50s
    store.dispatch('TICK', undefined, 120_000);

    expect(store.getState().workTime).toBeCloseTo(120);
    expect(store.getState().breakCredit).toBeCloseTo(50);
    expect(store.getState().workMode).toBe(MODE.STRAWBERRY);
  });

  it('records all newly crossed debt tiers on long wake and prevents buying credit from cheating on_time', () => {
    const store = new Store();
    const tiersSeen: number[] = [];
    const cycles: NonNullable<AppState['completedCycle']>[] = [];
    let burnoutCount = 0;

    store.subscribe((s) => {
      tiersSeen.push(...s.debtTiersReached);
      if (s.burnoutAlert) burnoutCount++;
      if (s.completedCycle) cycles.push(s.completedCycle);
    });

    // Work 111 min -> burnout alert fires once
    store.dispatch('START_WORK', undefined, 0);
    store.dispatch('TICK', undefined, 111 * 60 * 1000);
    expect(burnoutCount).toBe(1);

    // Enter break (credit = 37 min = 2220s), then jump 53 min -> clamped at -15 min (-900s)
    store.dispatch('START_BREAK', undefined, 111 * 60 * 1000);
    store.dispatch('TICK', undefined, (111 + 53) * 60 * 1000);
    expect(store.getState().breakCredit).toBe(AccrualEngine.MIN_CREDIT);
    expect(tiersSeen).toEqual([120, 300, 900]);

    // Buying credit back to positive after entering debt must NOT restore returnedOnTime
    expect(store.addPurchasedBreakCredit(1200, (111 + 53) * 60 * 1000)).toBe(true);
    expect(store.getState().breakCredit).toBeGreaterThan(0);

    store.dispatch('START_WORK', undefined, (111 + 53) * 60 * 1000);
    expect(cycles).toHaveLength(1);
    expect(cycles[0]!.returnedOnTime).toBe(false);
    expect(cycles[0]!.hadDebtDuringBreak).toBe(true);
    expect(cycles[0]!.burnedOut).toBe(true);
  });

  it('prevents purchased break credit from leaking into reachedMaxCredit on current or next session', () => {
    // Start with 70 min (4200s) natural credit
    localStorage.setItem(STORAGE_KEYS.BREAK_CREDIT, String(70 * 60));
    const store = new Store();
    const cycles: NonNullable<AppState['completedCycle']>[] = [];
    store.subscribe((s) => {
      if (s.completedCycle) cycles.push(s.completedCycle);
    });

    store.dispatch('START_WORK', undefined, 0);
    store.dispatch('START_BREAK', undefined, 30_000); // credit = 4210s
    // Buy +5 min (300s) -> reaches 4500s cap via purchased credit
    expect(store.addPurchasedBreakCredit(300, 30_000)).toBe(true);
    expect(store.getState().breakCredit).toBe(AccrualEngine.MAX_CREDIT);

    // Return to work immediately -> next session works 10s -> MUST NOT claim reachedMaxCredit
    store.dispatch('START_WORK', undefined, 30_000);
    store.dispatch('STOP', undefined, 40_000);

    expect(cycles).toHaveLength(2);
    expect(cycles[0]!.reachedMaxCredit).toBe(false);
    expect(cycles[1]!.reachedMaxCredit).toBe(false);
  });

  it('recovers an active session after mobile reload within 6h and discards stale >6h snapshots', () => {
    const startTs = 1_700_000_000_000;
    const s1 = new Store(startTs);
    s1.dispatch('START_WORK', undefined, startTs);
    s1.dispatch('TICK', undefined, startTs + 600_000); // 10 min worked
    s1.flushPersistence(startTs + 600_000);

    // Reload 5 minutes later -> recovers seamlessly with 15 min total work & 5 min kiwi credit
    const recovered = new Store(startTs + 900_000);
    expect(recovered.getState().status).toBe(STATUS.WORKING);
    expect(recovered.getState().workTime).toBeCloseTo(900);
    expect(recovered.getState().breakCredit).toBeCloseTo(300);

    // Reload 7 hours later (>6h window) -> cleanly discards stale active snapshot and stays IDLE
    const stale = new Store(startTs + 8 * 3_600_000);
    expect(stale.getState().status).toBe(STATUS.IDLE);
    expect(localStorage.getItem(STORAGE_KEYS.ACTIVE_SESSION)).toBeNull();
  });

  it('throttles localStorage writes during active 1 Hz ticking to protect mobile battery/flash', () => {
    const store = new Store(10_000);
    store.dispatch('START_WORK', undefined, 10_000);
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

    // Ticks within 30s throttle window should NOT hit localStorage
    store.dispatch('TICK', undefined, 15_000);
    store.dispatch('TICK', undefined, 25_000);
    store.dispatch('TICK', undefined, 39_000);
    expect(setItemSpy).not.toHaveBeenCalled();

    // Tick at +30s persists once
    store.dispatch('TICK', undefined, 40_000);
    expect(setItemSpy).toHaveBeenCalled();
    setItemSpy.mockRestore();
  });

  it('caps break debt at MIN_CREDIT (-15 minutes) during live ticks and session recovery', () => {
    const startTs = 1_700_000_000_000;
    const s1 = new Store(startTs);
    s1.dispatch('START_WORK', undefined, startTs);
    // Work 180s in kiwi -> 60s credit
    s1.dispatch('START_BREAK', undefined, startTs + 180_000);
    // Tick 3 hours into break -> capped at -15 min (-900s)
    s1.dispatch('TICK', undefined, startTs + 180_000 + 3 * 3_600_000);
    expect(s1.getState().breakCredit).toBe(AccrualEngine.MIN_CREDIT);
    s1.flushPersistence(startTs + 180_000 + 3 * 3_600_000);

    // Reopen 2 hours later (within 6h recovery window) -> stays capped at -15 min (-900s)
    const recovered = new Store(startTs + 180_000 + 5 * 3_600_000);
    expect(recovered.getState().status).toBe(STATUS.BREAK);
    expect(recovered.getState().breakCredit).toBe(AccrualEngine.MIN_CREDIT);
  });
});

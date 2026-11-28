import { describe, expect, it } from 'vitest';
import { MODE } from '../src/core/accrual.ts';
import { toLocalDayNumber, type SessionRecord } from '../src/core/badges.ts';
import {
  FruitEngine,
  type BasketItem,
  type DecayTimestamps,
  type FruitCycleInput
} from '../src/core/fruits.ts';

function localTs(year: number, month: number, day: number, hour: number, minute = 0): number {
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

function makeCycle(overrides: Partial<FruitCycleInput> = {}): FruitCycleInput {
  return {
    mode: MODE.KIWI,
    duration: 30 * 60,
    timestamp: localTs(2026, 11, 10, 14, 0),
    fromBreak: false,
    returnedOnTime: false,
    reachedMaxCredit: false,
    wasStopped: true,
    endedInDebt: false,
    hadDebtDuringBreak: false,
    burnedOut: false,
    breakCreditAfter: 600,
    ...overrides
  };
}

describe('FruitEngine wins', () => {
  it('awards kiwi, strawberry, lemon, blueberry, peach, and pineapple on qualifying cycles', () => {
    // Kiwi + Morning Lemon + On-time Peach
    const morningCycle = makeCycle({
      mode: MODE.KIWI,
      duration: 30 * 60,
      timestamp: localTs(2026, 11, 10, 8, 30),
      fromBreak: true,
      returnedOnTime: true
    });
    const res1 = FruitEngine.evaluateWins(morningCycle, [], { perfectCycles: 1, earlyReturns: 0 }, {});
    expect(res1.earned).toEqual(expect.arrayContaining(['kiwi', 'lemon', 'peach']));
    expect(res1.earned).not.toContain('strawberry');

    // Strawberry + Night Blueberry + Ultradian Pineapple
    const nightUltradian = makeCycle({
      mode: MODE.STRAWBERRY,
      duration: 80 * 60,
      timestamp: localTs(2026, 11, 10, 23, 30),
      fromBreak: true,
      returnedOnTime: true
    });
    const res2 = FruitEngine.evaluateWins(nightUltradian, [], { perfectCycles: 1, earlyReturns: 0 }, {});
    expect(res2.earned).toEqual(
      expect.arrayContaining(['strawberry', 'blueberry', 'peach', 'pineapple'])
    );
  });

  it('awards daily/streak/legendary fruits (tangerine, grape, watermelon, dragonfruit) at most once per day', () => {
    const dayTs = localTs(2026, 11, 14, 16, 0); // Saturday
    const sessions: SessionRecord[] = [
      // 4 prior days (Nov 10..13) for 5-day streak
      ...[10, 11, 12, 13].map((d) => ({
        mode: MODE.KIWI,
        duration: 25 * 60,
        earnedCredit: 500,
        timestamp: localTs(2026, 11, d, 12, 0),
        returnedOnTime: true
      })),
      // 2 earlier sessions today (Nov 14) totaling 100m
      {
        mode: MODE.KIWI,
        duration: 50 * 60,
        earnedCredit: 1000,
        timestamp: localTs(2026, 11, 14, 10, 0),
        returnedOnTime: true
      },
      {
        mode: MODE.KIWI,
        duration: 50 * 60,
        earnedCredit: 1000,
        timestamp: localTs(2026, 11, 14, 13, 0),
        returnedOnTime: true
      }
    ];

    // 3rd session today (30m -> weekend total 130m >= 2h, 3 valid sessions, 5-day streak, maxCredit + 3 perfectCycles)
    const thirdCycle = makeCycle({
      duration: 30 * 60,
      timestamp: dayTs,
      reachedMaxCredit: true
    });

    const first = FruitEngine.evaluateWins(
      thirdCycle,
      sessions,
      { perfectCycles: 3, earlyReturns: 0 },
      {}
    );
    expect(first.earned).toEqual(
      expect.arrayContaining(['kiwi', 'tangerine', 'grape', 'watermelon', 'dragonfruit'])
    );

    // Repeating another session same day MUST NOT re-award daily-capped fruits (anti-exploit!)
    const fourthCycle = makeCycle({
      duration: 25 * 60,
      timestamp: dayTs + 3600_000,
      reachedMaxCredit: true
    });
    const second = FruitEngine.evaluateWins(
      fourthCycle,
      sessions,
      { perfectCycles: 3, earlyReturns: 0 },
      first.updatedClaims
    );
    expect(second.earned).toContain('kiwi');
    expect(second.earned).not.toContain('tangerine');
    expect(second.earned).not.toContain('grape');
    expect(second.earned).not.toContain('watermelon');
    expect(second.earned).not.toContain('dragonfruit');
  });
});

describe('FruitEngine losses & decay', () => {
  it('triggers early-quit losses for kiwi (<5m) and tangerine (<10m) while ignoring <15s misclicks', () => {
    const misclick = makeCycle({ duration: 8, wasStopped: true, fromBreak: false });
    expect(FruitEngine.evaluateCycleLosses(misclick, 0)).toHaveLength(0);

    const quitAt3m = makeCycle({ duration: 180, wasStopped: true, fromBreak: false });
    const losses3m = FruitEngine.evaluateCycleLosses(quitAt3m, 0).map((l) => l.fruitId);
    expect(losses3m).toEqual(expect.arrayContaining(['kiwi', 'tangerine']));

    const quitAt7m = makeCycle({ duration: 420, wasStopped: true, fromBreak: false });
    const losses7m = FruitEngine.evaluateCycleLosses(quitAt7m, 0).map((l) => l.fruitId);
    expect(losses7m).toEqual(['tangerine']);
  });

  it('triggers strawberry on 2 consecutive debt breaks and blueberry on night stop without break', () => {
    const debtBreak = makeCycle({
      fromBreak: true,
      endedInDebt: true,
      hadDebtDuringBreak: true
    });
    expect(FruitEngine.evaluateCycleLosses(debtBreak, 1)).toHaveLength(0);
    expect(FruitEngine.evaluateCycleLosses(debtBreak, 2).map((l) => l.fruitId)).toContain(
      'strawberry'
    );

    // Regular 50m night study ending with STOP/sleep must NOT self-cancel a freshly earned blueberry
    const healthyNightStop = makeCycle({
      duration: 50 * 60,
      timestamp: localTs(2026, 11, 10, 23, 30),
      wasStopped: true,
      fromBreak: false,
      breakCreditAfter: 1000
    });
    expect(FruitEngine.evaluateCycleLosses(healthyNightStop, 0)).toHaveLength(0);

    // Excessive 95m continuous night session stopped without break triggers blueberry loss
    const excessiveNightNoBreak = makeCycle({
      duration: 95 * 60,
      timestamp: localTs(2026, 11, 11, 0, 15),
      wasStopped: true,
      fromBreak: false,
      breakCreditAfter: 1900
    });
    expect(FruitEngine.evaluateCycleLosses(excessiveNightNoBreak, 0).map((l) => l.fruitId)).toContain(
      'blueberry'
    );
  });

  it('evaluates live alert losses for peach, kiwi, blueberry, dragonfruit, and pineapple burnout', () => {
    const triggers = FruitEngine.evaluateLiveAlertLosses({
      breakEndedAlert: true,
      debtTiersReached: [120, 300, 900],
      burnoutAlert: true
    });
    expect(triggers.map((t) => t.fruitId)).toEqual([
      'peach',
      'kiwi',
      'blueberry',
      'dragonfruit',
      'pineapple'
    ]);
  });

  it('evaluates time-based idle decay idempotently across lemon, pineapple, grape, watermelon, and dragonfruit', () => {
    const start = localTs(2026, 11, 1, 10, 0);
    const eightDaysLater = start + 8 * 86_400_000;

    const basket: BasketItem[] = [
      { uid: 'l1', fruitId: 'lemon', harvestedAt: start },
      { uid: 'p1', fruitId: 'pineapple', harvestedAt: start },
      { uid: 'g1', fruitId: 'grape', harvestedAt: start },
      { uid: 'g2', fruitId: 'grape', harvestedAt: start },
      { uid: 'g3', fruitId: 'grape', harvestedAt: start },
      { uid: 'w1', fruitId: 'watermelon', harvestedAt: start },
      { uid: 'd1', fruitId: 'dragonfruit', harvestedAt: start }
    ];

    const decay: DecayTimestamps = {
      lastDaytimeSessionAt: start,
      lastValidSessionAt: start,
      lastValidSessionDay: toLocalDayNumber(start),
      lastStreakBreakDay: null,
      lastLemonDecayAt: null,
      lastPineappleDecayAt: null,
      lastDragonDecayAt: null
    };

    const res = FruitEngine.evaluateIdleDecay(basket, decay, eightDaysLater);
    const lostIds = res.losses.map((l) => l.fruitId);
    expect(lostIds).toEqual(
      expect.arrayContaining(['lemon', 'pineapple', 'grape', 'watermelon', 'dragonfruit'])
    );

    const grapeLoss = res.losses.find((l) => l.fruitId === 'grape');
    expect(grapeLoss?.count).toBe(2); // ceil(3/2)

    // Re-running on a subsequent day of the SAME broken streak must NOT keep halving grapes repeatedly
    const nextDay = eightDaysLater + 2 * 86_400_000;
    const repeat = FruitEngine.evaluateIdleDecay(
      basket.filter((b) => b.fruitId !== 'watermelon'),
      res.updatedDecay,
      nextDay
    );
    expect(repeat.losses.map((l) => l.fruitId)).not.toContain('grape');
  });
});

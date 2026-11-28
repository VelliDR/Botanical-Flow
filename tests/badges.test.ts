import { describe, expect, it } from 'vitest';
import { AccrualEngine, MODE } from '../src/core/accrual.ts';
import { BADGES, BadgeEngine, getNightOverlapSeconds, type SessionRecord } from '../src/core/badges.ts';

function localTimestamp(
  year: number,
  month: number,
  day: number,
  hour = 12,
  minute = 0
): number {
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

describe('BadgeEngine', () => {
  it('unlocks seed_sprout, early_dew, on_time, and reachedMaxCredit battery_full', () => {
    const endTs = localTimestamp(2026, 11, 10, 7, 30);
    const session: SessionRecord = {
      id: 1,
      mode: MODE.KIWI,
      duration: 30 * 60,
      earnedCredit: 600,
      timestamp: endTs,
      returnedOnTime: true,
      reachedMaxCredit: true
    };

    const unlocked = BadgeEngine.evaluateSession(session, [session]);
    expect(unlocked).toContain(BADGES.seed_sprout.id);
    expect(unlocked).toContain(BADGES.early_dew.id);
    expect(unlocked).toContain(BADGES.on_time.id);
    expect(unlocked).toContain(BADGES.battery_full.id);
  });

  it('does not unlock early_dew for a trivial <5s session', () => {
    const session: SessionRecord = {
      mode: MODE.KIWI,
      duration: 2,
      earnedCredit: 0,
      timestamp: localTimestamp(2026, 11, 10, 7, 15),
      returnedOnTime: false
    };

    const unlocked = BadgeEngine.evaluateSession(session, []);
    expect(unlocked).not.toContain(BADGES.early_dew.id);
  });

  it('calculates night_watch accurately across midnight even if started before 23:00', () => {
    // 22:45 -> 00:15 (90 min total, 75 min inside [23:00, 05:00))
    const endTs = localTimestamp(2026, 11, 11, 0, 15);
    const sessionCrossing: SessionRecord = {
      mode: MODE.KIWI,
      duration: 90 * 60,
      earnedCredit: 30 * 60,
      timestamp: endTs,
      returnedOnTime: false
    };
    expect(getNightOverlapSeconds(endTs - 90 * 60 * 1000, endTs)).toBe(75 * 60);
    expect(BadgeEngine.evaluateSession(sessionCrossing, [sessionCrossing])).toContain(
      BADGES.night_watch.id
    );

    // 22:30 -> 23:30 (60 min total, only 30 min after 23:00 -> should NOT unlock)
    const partialEnd = localTimestamp(2026, 11, 10, 23, 30);
    const partialSession: SessionRecord = {
      mode: MODE.KIWI,
      duration: 60 * 60,
      earnedCredit: 20 * 60,
      timestamp: partialEnd,
      returnedOnTime: false
    };
    expect(getNightOverlapSeconds(partialEnd - 60 * 60 * 1000, partialEnd)).toBe(30 * 60);
    expect(BadgeEngine.evaluateSession(partialSession, [partialSession])).not.toContain(
      BADGES.night_watch.id
    );
  });

  it('does not double-count current session when already included in allSessions', () => {
    const ts = localTimestamp(2026, 11, 12, 14, 0);
    // 2 hours is NOT 4 hours (silent_harvest requires 4h)
    const twoHourSession: SessionRecord = {
      id: 42,
      mode: MODE.STRAWBERRY,
      duration: 2 * 3600,
      earnedCredit: 3600,
      timestamp: ts,
      returnedOnTime: false
    };

    const unlocked = BadgeEngine.evaluateSession(twoHourSession, [twoHourSession]);
    expect(unlocked).not.toContain(BADGES.silent_harvest.id);

    // Two 2h sessions on same day = 4h -> unlocks silent_harvest
    const secondSession: SessionRecord = {
      id: 43,
      mode: MODE.KIWI,
      duration: 2 * 3600,
      earnedCredit: 2400,
      timestamp: ts + 3 * 3600 * 1000,
      returnedOnTime: false
    };
    expect(BadgeEngine.evaluateSession(secondSession, [twoHourSession, secondSession])).toContain(
      BADGES.silent_harvest.id
    );
  });

  it('detects 5-day and 7-day streaks across historical gaps and evaluates strawberry/weekend/cycle stats', () => {
    const history: SessionRecord[] = [
      // 7 consecutive days Nov 1..7
      ...[1, 2, 3, 4, 5, 6, 7].map((day, idx) => ({
        id: idx + 1,
        mode: MODE.STRAWBERRY,
        duration: 2 * 3600,
        earnedCredit: AccrualEngine.calculateCredit(MODE.STRAWBERRY, 2 * 3600),
        timestamp: localTimestamp(2026, 11, day, 15, 0),
        returnedOnTime: true
      })),
      // Gap on Nov 8..10, then session on Nov 11
      {
        id: 8,
        mode: MODE.KIWI,
        duration: 1800,
        earnedCredit: 600,
        timestamp: localTimestamp(2026, 11, 11, 15, 0),
        returnedOnTime: false
      }
    ];

    const latest = history[history.length - 1]!;
    const unlocked = BadgeEngine.evaluateSession(latest, history, {
      perfectCycles: 3,
      earlyReturns: 5
    });

    expect(unlocked).toContain(BADGES.deep_roots.id);
    expect(unlocked).toContain(BADGES.perfect_week.id);
    expect(unlocked).toContain(BADGES.strawberry_master.id); // 7 * 2h = 14h >= 10h
    expect(unlocked).toContain(BADGES.weekend_gardener.id); // Nov 1 2026 is Sunday, Nov 7 is Saturday
    expect(unlocked).toContain(BADGES.perfect_cycle.id);
    expect(unlocked).toContain(BADGES.zen_master.id);
  });
});

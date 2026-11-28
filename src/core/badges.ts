import { AccrualEngine, type Mode } from './accrual.ts';

export const BADGES = {
  seed_sprout: {
    id: 'seed_sprout',
    name: 'İlk Filiz',
    description: 'İlk 30 dk kesintisiz seans',
    icon: '🌱'
  },
  battery_full: {
    id: 'battery_full',
    name: 'Tam Şarj',
    description: '75 dk mola tavanına ulaşma',
    icon: '🔋'
  },
  early_dew: {
    id: 'early_dew',
    name: 'Erken Çiy',
    description: '06:00 - 08:00 arası tamamlanan seans',
    icon: '💧'
  },
  night_watch: {
    id: 'night_watch',
    name: 'Gece Nöbeti',
    description: '23:00 sonrası 60 dk çalışma',
    icon: '🦉'
  },
  silent_harvest: {
    id: 'silent_harvest',
    name: 'Sessiz Hasat',
    description: 'Tek bir günde toplam 4 saat odak',
    icon: '🌾'
  },
  deep_roots: {
    id: 'deep_roots',
    name: 'Kök Salma',
    description: '5 gün üst üste en az 1 seans',
    icon: '🌳'
  },
  on_time: {
    id: 'on_time',
    name: 'Dakik',
    description: 'Molayı borca girmeden tam vaktinde bitirme',
    icon: '⏱️'
  },
  strawberry_master: {
    id: 'strawberry_master',
    name: 'Çilek Sezonu',
    description: 'Çilek modunda 10 saat tamamlama',
    icon: '🍓'
  },
  weekend_gardener: {
    id: 'weekend_gardener',
    name: 'Hafta Sonu Bahçıvanı',
    description: 'Hafta sonu 2 saatlik odak',
    icon: '🏡'
  },
  perfect_cycle: {
    id: 'perfect_cycle',
    name: 'Mükemmel Döngü',
    description: '3 kez art arda zamanında çalışma',
    icon: '🔄'
  },
  perfect_week: {
    id: 'perfect_week',
    name: 'Takvim Ağacı',
    description: '7 gün boyunca kesintisiz her gün 1 seans',
    icon: '🗓️'
  },
  zen_master: {
    id: 'zen_master',
    name: 'Zen Ustası',
    description: '5 kez molayı erken bitirip çalışmaya dönme',
    icon: '🧘'
  }
} as const;

export type BadgeId = keyof typeof BADGES;

export interface BadgeDefinition {
  readonly id: BadgeId;
  readonly name: string;
  readonly description: string;
  readonly icon: string;
}

export interface SessionRecord {
  id?: number;
  mode: Mode;
  duration: number;
  earnedCredit: number;
  timestamp: number;
  returnedOnTime: boolean;
  reachedMaxCredit?: boolean;
}

export interface CycleStats {
  perfectCycles: number;
  earlyReturns: number;
}

export function isBadgeId(value: unknown): value is BadgeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(BADGES, value);
}

const MS_PER_DAY = 86_400_000;

export function toLocalDayNumber(timestamp: number): number {
  const d = new Date(timestamp);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / MS_PER_DAY);
}

function isWeekendDay(timestamp: number): boolean {
  const day = new Date(timestamp).getDay();
  return day === 0 || day === 6;
}

function getMaxConsecutiveDays(dayNumbers: number[]): number {
  if (dayNumbers.length === 0) return 0;
  const sorted = [...new Set(dayNumbers)].sort((a, b) => a - b);
  let maxStreak = 1;
  let currentStreak = 1;

  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const curr = sorted[i]!;
    if (curr - prev === 1) {
      currentStreak++;
      if (currentStreak > maxStreak) {
        maxStreak = currentStreak;
      }
    } else {
      currentStreak = 1;
    }
  }
  return maxStreak;
}

/**
 * Computes how many seconds of the interval [startMs, endMs] fall inside local night hours [23:00, 05:00).
 */
export function getNightOverlapSeconds(startMs: number, endMs: number): number {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return 0;
  }
  if (endMs - startMs >= MS_PER_DAY) {
    return 6 * 3600;
  }

  const startDate = new Date(startMs);
  const cursor = new Date(
    startDate.getFullYear(),
    startDate.getMonth(),
    startDate.getDate() - 1,
    0,
    0,
    0,
    0
  );

  let overlapMs = 0;
  while (cursor.getTime() <= endMs) {
    const y = cursor.getFullYear();
    const m = cursor.getMonth();
    const d = cursor.getDate();

    const nightStart = new Date(y, m, d, 23, 0, 0, 0).getTime();
    const nightEnd = new Date(y, m, d + 1, 5, 0, 0, 0).getTime();

    const overlapStart = Math.max(startMs, nightStart);
    const overlapEnd = Math.min(endMs, nightEnd);
    if (overlapEnd > overlapStart) {
      overlapMs += overlapEnd - overlapStart;
    }

    cursor.setDate(d + 1);
  }

  return overlapMs / 1000;
}

function deduplicateSessions(session: SessionRecord, allSessions: SessionRecord[]): SessionRecord[] {
  const isIncluded = allSessions.some(
    (s) =>
      s === session ||
      (s.id !== undefined && session.id !== undefined && s.id === session.id) ||
      (s.timestamp === session.timestamp &&
        s.duration === session.duration &&
        s.mode === session.mode)
  );
  return isIncluded ? allSessions : [...allSessions, session];
}

export class BadgeEngine {
  /**
   * Evaluates badges earned by a completed session + historical sessions + cycle stats.
   */
  static evaluateSession(
    session: SessionRecord,
    allSessions: SessionRecord[],
    stats: CycleStats = { perfectCycles: 0, earlyReturns: 0 }
  ): BadgeId[] {
    const unlockedBadges = new Set<BadgeId>();
    const safeDuration = Number.isFinite(session.duration) && session.duration > 0 ? session.duration : 0;
    const sessionDate = new Date(session.timestamp);
    const endHour = sessionDate.getHours();

    // 1. seed_sprout (İlk Filiz) - İlk 30 dk kesintisiz seans
    if (safeDuration >= 30 * 60) {
      unlockedBadges.add(BADGES.seed_sprout.id);
    }

    // 2. battery_full (Tam Şarj) - 75 dk mola tavanına ulaşma (4500 sn)
    if (
      session.reachedMaxCredit === true ||
      Math.round(session.earnedCredit) >= AccrualEngine.MAX_CREDIT
    ) {
      unlockedBadges.add(BADGES.battery_full.id);
    }

    // 3. early_dew (Erken Çiy) - 06:00 - 08:00 arası tamamlanan seans
    if (safeDuration >= 5 && endHour >= 6 && endHour < 8) {
      unlockedBadges.add(BADGES.early_dew.id);
    }

    // 4. night_watch (Gece Nöbeti) - 23:00 sonrası 60 dk çalışma (23:00 - 05:00 arası en az 60 dk)
    if (safeDuration >= 60 * 60) {
      const startMs = session.timestamp - safeDuration * 1000;
      if (getNightOverlapSeconds(startMs, session.timestamp) >= 60 * 60) {
        unlockedBadges.add(BADGES.night_watch.id);
      }
    }

    const normalizedSessions = deduplicateSessions(session, allSessions);
    this.evaluateAggregateBadges(normalizedSessions, stats, unlockedBadges);

    // 7. on_time (Dakik) - Molayı borca girmeden tam vaktinde bitirme
    if (session.returnedOnTime === true) {
      unlockedBadges.add(BADGES.on_time.id);
    }

    return [...unlockedBadges];
  }

  /**
   * Evaluates badges across an entire imported or existing session history.
   */
  static evaluateHistory(
    allSessions: SessionRecord[],
    stats: CycleStats = { perfectCycles: 0, earlyReturns: 0 }
  ): BadgeId[] {
    const unlocked = new Set<BadgeId>();
    for (const session of allSessions) {
      for (const badgeId of this.evaluateSession(session, allSessions, stats)) {
        unlocked.add(badgeId);
      }
    }
    this.evaluateAggregateBadges(allSessions, stats, unlocked);
    return [...unlocked];
  }

  private static evaluateAggregateBadges(
    sessions: SessionRecord[],
    stats: CycleStats,
    unlocked: Set<BadgeId>
  ): void {
    const dailyTotals = new Map<number, number>();
    const weekendDailyTotals = new Map<number, number>();
    let strawberryDuration = 0;

    for (const s of sessions) {
      if (!Number.isFinite(s.duration) || s.duration <= 0 || !Number.isFinite(s.timestamp)) {
        continue;
      }
      const dayNum = toLocalDayNumber(s.timestamp);
      dailyTotals.set(dayNum, (dailyTotals.get(dayNum) ?? 0) + s.duration);

      if (isWeekendDay(s.timestamp)) {
        weekendDailyTotals.set(dayNum, (weekendDailyTotals.get(dayNum) ?? 0) + s.duration);
      }

      if (s.mode === 'strawberry') {
        strawberryDuration += s.duration;
      }
    }

    // 5. silent_harvest (Sessiz Hasat) - Tek bir günde toplam 4 saat odak
    for (const duration of dailyTotals.values()) {
      if (duration >= 4 * 3600) {
        unlocked.add(BADGES.silent_harvest.id);
        break;
      }
    }

    // 6 & 10. deep_roots (5 gün) & perfect_week (7 gün üst üste en az 1 seans)
    const maxStreak = getMaxConsecutiveDays([...dailyTotals.keys()]);
    if (maxStreak >= 5) {
      unlocked.add(BADGES.deep_roots.id);
    }
    if (maxStreak >= 7) {
      unlocked.add(BADGES.perfect_week.id);
    }

    // 8. strawberry_master (Çilek Sezonu) - Çilek modunda 10 saat tamamlama
    if (strawberryDuration >= 10 * 3600) {
      unlocked.add(BADGES.strawberry_master.id);
    }

    // 9. weekend_gardener (Hafta Sonu Bahçıvanı) - Hafta sonu 2 saatlik odak
    for (const duration of weekendDailyTotals.values()) {
      if (duration >= 2 * 3600) {
        unlocked.add(BADGES.weekend_gardener.id);
        break;
      }
    }

    // 11. perfect_cycle (Mükemmel Döngü)
    if (stats.perfectCycles >= 3) {
      unlocked.add(BADGES.perfect_cycle.id);
    }

    // 12. zen_master (Zen Ustası)
    if (stats.earlyReturns >= 5) {
      unlocked.add(BADGES.zen_master.id);
    }
  }
}

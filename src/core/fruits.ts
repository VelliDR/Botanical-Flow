import { MODE, type Mode } from './accrual.ts';
import {
  getNightOverlapSeconds,
  toLocalDayNumber,
  type CycleStats,
  type SessionRecord
} from './badges.ts';

export type FruitRarity = 'common' | 'uncommon' | 'epic' | 'legendary';

export const FRUITS = {
  kiwi: {
    id: 'kiwi',
    name: 'Chibi Kivi',
    rarity: 'common' as FruitRarity,
    baseValue: 10,
    image: 'fruits/kiwi.webp',
    winRule: 'Kivi (3:1) modunda kesintisiz 25+ dk odak tamamla.',
    loseRule: 'Mola borcuna gir (-2 dk) veya 5 dk dolmadan seansı yarım bırak.'
  },
  strawberry: {
    id: 'strawberry',
    name: 'Chibi Çilek',
    rarity: 'common' as FruitRarity,
    baseValue: 12,
    image: 'fruits/strawberry.webp',
    winRule: 'Çilek (2:1) modunda kesintisiz 25+ dk odak tamamla.',
    loseRule: 'Üst üste 2 kez molayı borçla bitir.'
  },
  lemon: {
    id: 'lemon',
    name: 'Chibi Limon',
    rarity: 'uncommon' as FruitRarity,
    baseValue: 22,
    image: 'fruits/lemon.webp',
    winRule: '06:00 - 09:30 arası tamamlanan 30+ dk sabah odağı yap.',
    loseRule: '48 saat boyunca hiç gündüz/sabah odağı yapmazsan kurur.'
  },
  blueberry: {
    id: 'blueberry',
    name: 'Chibi Yaban Mersini',
    rarity: 'uncommon' as FruitRarity,
    baseValue: 26,
    image: 'fruits/blueberry.webp',
    winRule: '22:00 - 05:00 gece penceresinde net 45+ dk odak tamamla.',
    loseRule: '90+ dk gece seansını mola almadan zorla veya -5 dk mola borcuna gir.'
  },
  peach: {
    id: 'peach',
    name: 'Chibi Şeftali',
    rarity: 'uncommon' as FruitRarity,
    baseValue: 28,
    image: 'fruits/peach.webp',
    winRule: '25+ dk çalışma sonrası molayı borca girmeden tamamla.',
    loseRule: 'Mola süresini aşıp borca düştüğün anda çürür.'
  },
  tangerine: {
    id: 'tangerine',
    name: 'Chibi Mandalina',
    rarity: 'uncommon' as FruitRarity,
    baseValue: 32,
    image: 'fruits/tangerine.webp',
    winRule: 'Aynı gün içinde en az 3 geçerli (20+ dk) odak seansı tamamla.',
    loseRule: '10 dk dolmadan bir odak seansını yarım bırakırsan dökülür.'
  },
  pineapple: {
    id: 'pineapple',
    name: 'Chibi Ananas',
    rarity: 'epic' as FruitRarity,
    baseValue: 55,
    image: 'fruits/pineapple.webp',
    winRule: '75 - 95 dk arası Ultradian blok tamamlayıp molaya çık.',
    loseRule: '110 dk üzeri molasız aşırı çalışma veya 72 saat pasiflikte kavrulur.'
  },
  grape: {
    id: 'grape',
    name: 'Chibi Üzüm',
    rarity: 'epic' as FruitRarity,
    baseValue: 65,
    image: 'fruits/grape.webp',
    winRule: '5 gün üst üste her gün en az 1 geçerli (20+ dk) seans yap.',
    loseRule: 'Günlük seri bozulduğunda sepetteki salkımların yarısı kurur.'
  },
  watermelon: {
    id: 'watermelon',
    name: 'Chibi Karpuz',
    rarity: 'epic' as FruitRarity,
    baseValue: 75,
    image: 'fruits/watermelon.webp',
    winRule: 'Tek günde 4 saat veya hafta sonu bir günde 2 saat odaklan.',
    loseRule: 'Sepette 5 gün satılmadan bekletilirse çatlar.'
  },
  dragonfruit: {
    id: 'dragonfruit',
    name: 'Chibi Ejder Meyvesi',
    rarity: 'legendary' as FruitRarity,
    baseValue: 140,
    image: 'fruits/dragonfruit.webp',
    winRule: '75 dk mola tavanına ulaş ve 3 kez art arda mükemmel döngü tamamla.',
    loseRule: '-15 dk ağır mola borcuna gir veya 7 gün tam pasif kal.'
  }
} as const;

export type FruitId = keyof typeof FRUITS;

export const FRUIT_IDS = Object.keys(FRUITS) as FruitId[];

export function isFruitId(value: unknown): value is FruitId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FRUITS, value);
}

export interface BasketItem {
  uid: string;
  fruitId: FruitId;
  harvestedAt: number;
  golden?: boolean;
}

export interface FruitCycleInput {
  mode: Mode;
  duration: number;
  timestamp: number;
  fromBreak: boolean;
  returnedOnTime: boolean;
  reachedMaxCredit: boolean;
  wasStopped: boolean;
  endedInDebt: boolean;
  hadDebtDuringBreak: boolean;
  burnedOut: boolean;
  breakCreditAfter: number;
}

export interface FruitLossTrigger {
  fruitId: FruitId;
  count: number;
  reason: string;
  halfStack?: boolean;
}

export interface DailyClaimMap {
  tangerine?: number;
  grape?: number;
  watermelon?: number;
  dragonfruit?: number;
}

export interface DecayTimestamps {
  lastDaytimeSessionAt: number | null;
  lastValidSessionAt: number | null;
  lastValidSessionDay: number | null;
  lastStreakBreakDay: number | null;
  lastLemonDecayAt: number | null;
  lastPineappleDecayAt: number | null;
  lastDragonDecayAt: number | null;
}

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const MIN_VALID_SESSION_SEC = 20 * 60;
const EARLY_QUIT_GRACE_SEC = 15;

/**
 * Computes overlap in seconds between [startMs, endMs] and local night window [22:00, 05:00).
 */
export function getExtendedNightOverlapSeconds(startMs: number, endMs: number): number {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return 0;
  }
  if (endMs - startMs >= MS_PER_DAY) {
    return 7 * 3600;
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

    const nightStart = new Date(y, m, d, 22, 0, 0, 0).getTime();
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

function getCurrentConsecutiveValidDays(
  sessions: SessionRecord[],
  targetDayNum: number
): number {
  const validDays = new Set<number>();
  for (const s of sessions) {
    if (Number.isFinite(s.duration) && s.duration >= MIN_VALID_SESSION_SEC) {
      validDays.add(toLocalDayNumber(s.timestamp));
    }
  }
  let streak = 0;
  let day = targetDayNum;
  while (validDays.has(day)) {
    streak++;
    day--;
  }
  return streak;
}

export class FruitEngine {
  /**
   * Evaluates which fruits are earned by a completed work/break cycle.
   * Daily/streak milestones are capped to once per calendar day via dailyClaims to prevent farming.
   */
  static evaluateWins(
    cycle: FruitCycleInput,
    allSessions: SessionRecord[],
    stats: CycleStats,
    dailyClaims: DailyClaimMap
  ): { earned: FruitId[]; updatedClaims: DailyClaimMap } {
    const earned: FruitId[] = [];
    const updatedClaims: DailyClaimMap = { ...dailyClaims };
    const duration = Number.isFinite(cycle.duration) && cycle.duration > 0 ? cycle.duration : 0;

    if (duration < 20 * 60) {
      return { earned, updatedClaims };
    }

    const endDate = new Date(cycle.timestamp);
    const endHour = endDate.getHours();
    const endMin = endDate.getMinutes();
    const startMs = cycle.timestamp - duration * 1000;
    const todayNum = toLocalDayNumber(cycle.timestamp);

    // 1. Chibi Kivi: Kiwi mode 25+ min
    if (cycle.mode === MODE.KIWI && duration >= 25 * 60) {
      earned.push('kiwi');
    }

    // 2. Chibi Çilek: Strawberry mode 25+ min
    if (cycle.mode === MODE.STRAWBERRY && duration >= 25 * 60) {
      earned.push('strawberry');
    }

    // 3. Chibi Limon: 06:00 - 09:30 morning finish, 30+ min
    const isMorningWindow = endHour >= 6 && (endHour < 9 || (endHour === 9 && endMin <= 30));
    if (duration >= 30 * 60 && isMorningWindow) {
      earned.push('lemon');
    }

    // 4. Chibi Yaban Mersini: 22:00 - 05:00 net 45+ min night focus
    if (duration >= 45 * 60 && getExtendedNightOverlapSeconds(startMs, cycle.timestamp) >= 45 * 60) {
      earned.push('blueberry');
    }

    // 5. Chibi Şeftali: 25+ min work + break completed on time
    if (cycle.fromBreak && duration >= 25 * 60 && cycle.returnedOnTime) {
      earned.push('peach');
    }

    // Ensure current cycle is accounted for in session list without double-counting
    const hasCurrent = allSessions.some(
      (s) => s.timestamp === cycle.timestamp && s.duration === duration && s.mode === cycle.mode
    );
    const normalized: SessionRecord[] = hasCurrent
      ? allSessions
      : [
          ...allSessions,
          {
            mode: cycle.mode,
            duration,
            earnedCredit: 0,
            timestamp: cycle.timestamp,
            returnedOnTime: cycle.returnedOnTime
          }
        ];

    const todaySessions = normalized.filter((s) => toLocalDayNumber(s.timestamp) === todayNum);
    const todayValidCount = todaySessions.filter((s) => s.duration >= MIN_VALID_SESSION_SEC).length;
    const todayTotalDuration = todaySessions.reduce((acc, s) => acc + s.duration, 0);

    // 6. Chibi Mandalina: 3+ valid (20+ min) sessions today (max 1/day)
    if (todayValidCount >= 3 && updatedClaims.tangerine !== todayNum) {
      earned.push('tangerine');
      updatedClaims.tangerine = todayNum;
    }

    // 7. Chibi Ananas: 75-95 min Ultradian block followed by break
    if (cycle.fromBreak && duration >= 75 * 60 && duration <= 95 * 60) {
      earned.push('pineapple');
    }

    // 8. Chibi Üzüm: 5 consecutive days with >= 20 min session (max 1/day)
    const streak = getCurrentConsecutiveValidDays(normalized, todayNum);
    if (streak >= 5 && updatedClaims.grape !== todayNum) {
      earned.push('grape');
      updatedClaims.grape = todayNum;
    }

    // 9. Chibi Karpuz: 4h in a day OR 2h on a weekend day (max 1/day)
    const isWeekend = endDate.getDay() === 0 || endDate.getDay() === 6;
    const qualifiesWatermelon =
      todayTotalDuration >= 4 * 3600 || (isWeekend && todayTotalDuration >= 2 * 3600);
    if (qualifiesWatermelon && updatedClaims.watermelon !== todayNum) {
      earned.push('watermelon');
      updatedClaims.watermelon = todayNum;
    }

    // 10. Chibi Ejder Meyvesi: Reached 75 min max credit + 3 consecutive perfect cycles (max 1/day)
    if (
      cycle.reachedMaxCredit &&
      stats.perfectCycles >= 3 &&
      duration >= 25 * 60 &&
      updatedClaims.dragonfruit !== todayNum
    ) {
      earned.push('dragonfruit');
      updatedClaims.dragonfruit = todayNum;
    }

    return { earned, updatedClaims };
  }

  /**
   * Evaluates immediate loss triggers on cycle stop/transition (early quit, consecutive break debt, night no-break).
   */
  static evaluateCycleLosses(
    cycle: FruitCycleInput,
    consecutiveDebtBreaks: number
  ): FruitLossTrigger[] {
    const losses: FruitLossTrigger[] = [];
    const duration = Number.isFinite(cycle.duration) && cycle.duration > 0 ? cycle.duration : 0;

    // Early quit during work (ignore accidental < 15s clicks)
    if (cycle.wasStopped && !cycle.fromBreak && duration >= EARLY_QUIT_GRACE_SEC) {
      if (duration < 5 * 60) {
        losses.push({
          fruitId: 'kiwi',
          count: 1,
          reason: '5 dakika dolmadan odak seansı yarım bırakıldı'
        });
      }
      if (duration < 10 * 60) {
        losses.push({
          fruitId: 'tangerine',
          count: 1,
          reason: '10 dakika dolmadan odak seansı yarım bırakıldı'
        });
      }
    }

    // Consecutive break debt >= 2 -> Strawberry loss
    if (
      cycle.fromBreak &&
      (cycle.endedInDebt || cycle.hadDebtDuringBreak) &&
      consecutiveDebtBreaks > 0 &&
      consecutiveDebtBreaks % 2 === 0
    ) {
      losses.push({
        fruitId: 'strawberry',
        count: 1,
        reason: 'Üst üste 2 molada borca girildi'
      });
    }

    // Excessive 90+ min night session stopped without taking break while having credit -> Blueberry loss
    // (Regular 45-89m night study ending with STOP/sleep is healthy and never self-cancels a freshly earned blueberry)
    if (cycle.wasStopped && !cycle.fromBreak && duration >= 90 * 60 && cycle.breakCreditAfter >= 60) {
      const startMs = cycle.timestamp - duration * 1000;
      const nightOverlap = Math.max(
        getNightOverlapSeconds(startMs, cycle.timestamp),
        getExtendedNightOverlapSeconds(startMs, cycle.timestamp)
      );
      if (nightOverlap >= 45 * 60) {
        losses.push({
          fruitId: 'blueberry',
          count: 1,
          reason: '90+ dk gece odağı mola alınmadan kapatıldı'
        });
      }
    }

    return losses;
  }

  /**
   * Evaluates live threshold loss triggers fired from Store (debt tiers & burnout).
   */
  static evaluateLiveAlertLosses(alerts: {
    breakEndedAlert: boolean;
    debtTiersReached: readonly (120 | 300 | 900)[];
    burnoutAlert: boolean;
  }): FruitLossTrigger[] {
    const losses: FruitLossTrigger[] = [];

    if (alerts.breakEndedAlert) {
      losses.push({
        fruitId: 'peach',
        count: 1,
        reason: 'Mola süresi aşılarak borca girildi'
      });
    }

    for (const tier of alerts.debtTiersReached) {
      if (tier === 120) {
        losses.push({
          fruitId: 'kiwi',
          count: 1,
          reason: 'Mola borcu 2 dakikayı aştı'
        });
      } else if (tier === 300) {
        losses.push({
          fruitId: 'blueberry',
          count: 1,
          reason: 'Mola borcu 5 dakikayı aştı'
        });
      } else if (tier === 900) {
        losses.push({
          fruitId: 'dragonfruit',
          count: 1,
          reason: 'Mola borcu 15 dakikayı aştı'
        });
      }
    }

    if (alerts.burnoutAlert) {
      losses.push({
        fruitId: 'pineapple',
        count: 1,
        reason: '110 dakika üzeri molasız çalışma (tükenmişlik sınırı)'
      });
    }

    return losses;
  }

  /**
   * Evaluates time-based freshness / inactivity decay (Lemon 48h, Pineapple 72h, Grape missed day, Watermelon 5d, Dragonfruit 7d).
   * Idempotent: updates timestamps so reloads never repeatedly trigger the same decay event.
   */
  static evaluateIdleDecay(
    basket: BasketItem[],
    decay: DecayTimestamps,
    now: number = Date.now()
  ): { losses: FruitLossTrigger[]; updatedDecay: DecayTimestamps } {
    const losses: FruitLossTrigger[] = [];
    const updatedDecay: DecayTimestamps = { ...decay };
    const todayNum = toLocalDayNumber(now);

    const hasFruit = (id: FruitId): boolean => basket.some((item) => item.fruitId === id);

    // 3. Lemon: 48h without daytime/morning session (06:00 - 18:00)
    if (hasFruit('lemon')) {
      const oldestLemon = Math.min(
        ...basket.filter((i) => i.fruitId === 'lemon').map((i) => i.harvestedAt)
      );
      const refTime = Math.max(
        updatedDecay.lastDaytimeSessionAt ?? oldestLemon,
        updatedDecay.lastLemonDecayAt ?? 0,
        oldestLemon
      );
      if (now - refTime >= 48 * MS_PER_HOUR) {
        losses.push({
          fruitId: 'lemon',
          count: 1,
          reason: '48 saat boyunca gündüz odağı yapılmadığı için kurudu'
        });
        updatedDecay.lastLemonDecayAt = now;
      }
    }

    // 7. Pineapple: 72h inactivity
    if (hasFruit('pineapple')) {
      const oldestPineapple = Math.min(
        ...basket.filter((i) => i.fruitId === 'pineapple').map((i) => i.harvestedAt)
      );
      const refTime = Math.max(
        updatedDecay.lastValidSessionAt ?? oldestPineapple,
        updatedDecay.lastPineappleDecayAt ?? 0,
        oldestPineapple
      );
      if (now - refTime >= 72 * MS_PER_HOUR) {
        losses.push({
          fruitId: 'pineapple',
          count: 1,
          reason: '72 saat odak yapılmadığı için kurudu'
        });
        updatedDecay.lastPineappleDecayAt = now;
      }
    }

    // 8. Grape: Missed a full calendar day (streak broken) — triggers ONCE per broken streak
    if (
      hasFruit('grape') &&
      updatedDecay.lastValidSessionDay !== null &&
      todayNum - updatedDecay.lastValidSessionDay >= 2 &&
      updatedDecay.lastStreakBreakDay !== updatedDecay.lastValidSessionDay
    ) {
      const grapeCount = basket.filter((i) => i.fruitId === 'grape').length;
      losses.push({
        fruitId: 'grape',
        count: Math.max(1, Math.ceil(grapeCount / 2)),
        halfStack: true,
        reason: 'Günlük seri bozulduğu için üzümlerin yarısı kurudu'
      });
      updatedDecay.lastStreakBreakDay = updatedDecay.lastValidSessionDay;
    }

    // 9. Watermelon: Unsold in basket for >= 5 days
    const expiredWatermelons = basket.filter(
      (i) => i.fruitId === 'watermelon' && now - i.harvestedAt >= 5 * MS_PER_DAY
    );
    if (expiredWatermelons.length > 0) {
      losses.push({
        fruitId: 'watermelon',
        count: expiredWatermelons.length,
        reason: 'Sepette 5 gün satılmadan beklediği için çatladı'
      });
    }

    // 10. Dragonfruit: 7 days complete inactivity
    if (hasFruit('dragonfruit')) {
      const oldestDragon = Math.min(
        ...basket.filter((i) => i.fruitId === 'dragonfruit').map((i) => i.harvestedAt)
      );
      const refTime = Math.max(
        updatedDecay.lastValidSessionAt ?? oldestDragon,
        updatedDecay.lastDragonDecayAt ?? 0,
        oldestDragon
      );
      if (now - refTime >= 7 * MS_PER_DAY) {
        losses.push({
          fruitId: 'dragonfruit',
          count: 1,
          reason: '7 gün tam pasiflik nedeniyle ışıltısını kaybetti'
        });
        updatedDecay.lastDragonDecayAt = now;
      }
    }

    return { losses, updatedDecay };
  }

  /**
   * Computes remaining freshness ratio (0..1) for UI indicator.
   */
  static getFreshnessStatus(
    item: BasketItem,
    decay: DecayTimestamps,
    now: number = Date.now()
  ): 'fresh' | 'sensitive' {
    const ageMs = now - item.harvestedAt;
    if (item.fruitId === 'watermelon' && ageMs >= 3.5 * MS_PER_DAY) return 'sensitive';
    if (item.fruitId === 'lemon') {
      const ref = Math.max(decay.lastDaytimeSessionAt ?? item.harvestedAt, item.harvestedAt);
      if (now - ref >= 32 * MS_PER_HOUR) return 'sensitive';
    }
    if (item.fruitId === 'pineapple') {
      const ref = Math.max(decay.lastValidSessionAt ?? item.harvestedAt, item.harvestedAt);
      if (now - ref >= 54 * MS_PER_HOUR) return 'sensitive';
    }
    if (item.fruitId === 'dragonfruit') {
      const ref = Math.max(decay.lastValidSessionAt ?? item.harvestedAt, item.harvestedAt);
      if (now - ref >= 5 * MS_PER_DAY) return 'sensitive';
    }
    return 'fresh';
  }
}

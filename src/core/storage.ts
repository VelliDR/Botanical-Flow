import { MODE, isMode } from './accrual.ts';
import {
  isBadgeId,
  type BadgeId,
  type CycleStats,
  type SessionRecord
} from './badges.ts';
import { isFruitId, type BasketItem, type DailyClaimMap, type DecayTimestamps } from './fruits.ts';
import {
  MARKET_LIMITS,
  createDefaultMarketState,
  isThemeId,
  type MarketState,
  type ThemeId
} from './market.ts';

const DB_NAME = 'botanical_flow_db';
const DB_VERSION = 1;
const STORE_NAME = 'sessions';

export const STORAGE_KEYS = {
  BREAK_CREDIT: 'bf_break_credit',
  MODE: 'bf_mode',
  ACTIVE_SESSION: 'bf_active_session',
  BADGES: 'bf_badges',
  STATS: 'bf_stats',
  MARKET: 'bf_market',
  LAST_BACKUP: 'bf_last_backup',
  WAKE_LOCK_ENABLED: 'bf_wake_lock',
  AMBIENT_ECO_MODE: 'bf_ambient_eco'
} as const;

interface BackupPayload {
  appName?: unknown;
  version?: unknown;
  exportDate?: unknown;
  sessions?: unknown;
  badges?: unknown;
  stats?: unknown;
  market?: unknown;
}

function safeReadStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeWriteStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function toNonNegInt(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

function toNullableTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function sanitizeStats(raw: unknown): CycleStats {
  if (!raw || typeof raw !== 'object') {
    return { perfectCycles: 0, earlyReturns: 0 };
  }
  const obj = raw as Record<string, unknown>;
  return {
    perfectCycles: toNonNegInt(obj.perfectCycles, 0),
    earlyReturns: toNonNegInt(obj.earlyReturns, 0)
  };
}

function sanitizeBasketItem(raw: unknown): BasketItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!isFruitId(obj.fruitId)) return null;
  const harvestedAt =
    typeof obj.harvestedAt === 'number' && Number.isFinite(obj.harvestedAt) && obj.harvestedAt > 0
      ? obj.harvestedAt
      : Date.now();
  const uid =
    typeof obj.uid === 'string' && obj.uid.trim().length > 0
      ? obj.uid
      : `${obj.fruitId}_${harvestedAt}_${Math.floor(Math.random() * 100_000)}`;

  const item: BasketItem = { uid, fruitId: obj.fruitId, harvestedAt };
  if (obj.golden === true) item.golden = true;
  return item;
}

function sanitizeDailyClaims(raw: unknown): DailyClaimMap {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const out: DailyClaimMap = {};
  if (typeof obj.tangerine === 'number' && Number.isFinite(obj.tangerine)) out.tangerine = obj.tangerine;
  if (typeof obj.grape === 'number' && Number.isFinite(obj.grape)) out.grape = obj.grape;
  if (typeof obj.watermelon === 'number' && Number.isFinite(obj.watermelon)) out.watermelon = obj.watermelon;
  if (typeof obj.dragonfruit === 'number' && Number.isFinite(obj.dragonfruit)) out.dragonfruit = obj.dragonfruit;
  return out;
}

function sanitizeDecay(raw: unknown): DecayTimestamps {
  const defaults = createDefaultMarketState().decay;
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;
  return {
    lastDaytimeSessionAt: toNullableTimestamp(obj.lastDaytimeSessionAt),
    lastValidSessionAt: toNullableTimestamp(obj.lastValidSessionAt),
    lastValidSessionDay:
      typeof obj.lastValidSessionDay === 'number' && Number.isFinite(obj.lastValidSessionDay)
        ? Math.floor(obj.lastValidSessionDay)
        : null,
    lastStreakBreakDay:
      typeof obj.lastStreakBreakDay === 'number' && Number.isFinite(obj.lastStreakBreakDay)
        ? Math.floor(obj.lastStreakBreakDay)
        : null,
    lastLemonDecayAt: toNullableTimestamp(obj.lastLemonDecayAt),
    lastPineappleDecayAt: toNullableTimestamp(obj.lastPineappleDecayAt),
    lastDragonDecayAt: toNullableTimestamp(obj.lastDragonDecayAt)
  };
}

export function sanitizeMarketState(raw: unknown): MarketState {
  const defaults = createDefaultMarketState();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;

  const basketCapacity = Math.max(
    MARKET_LIMITS.BASE_CAPACITY,
    Math.min(12, toNonNegInt(obj.basketCapacity, MARKET_LIMITS.BASE_CAPACITY))
  );

  const rawBasket = Array.isArray(obj.basket) ? obj.basket : [];
  const seenUids = new Set<string>();
  const basket: BasketItem[] = [];
  for (const entry of rawBasket) {
    if (basket.length >= basketCapacity) break;
    const item = sanitizeBasketItem(entry);
    if (!item || seenUids.has(item.uid)) continue;
    seenUids.add(item.uid);
    basket.push(item);
  }

  const rawEncyclopedia = Array.isArray(obj.encyclopedia) ? obj.encyclopedia : [];
  const encyclopedia = [...new Set([...rawEncyclopedia.filter(isFruitId), ...basket.map((b) => b.fruitId)])];

  const rawThemes = Array.isArray(obj.unlockedThemes) ? obj.unlockedThemes.filter(isThemeId) : [];
  const unlockedThemes: ThemeId[] = [...new Set<ThemeId>(['default', ...rawThemes])];
  const activeTheme: ThemeId =
    isThemeId(obj.activeTheme) && unlockedThemes.includes(obj.activeTheme)
      ? obj.activeTheme
      : 'default';

  return {
    coins: toNonNegInt(obj.coins, 0),
    basket,
    basketCapacity,
    encyclopedia,
    fridgeShields: Math.min(MARKET_LIMITS.MAX_SHIELD_STACK, toNonNegInt(obj.fridgeShields, 0)),
    goldenFertilizers: Math.min(
      MARKET_LIMITS.MAX_FERTILIZER_STACK,
      toNonNegInt(obj.goldenFertilizers, 0)
    ),
    unlockedThemes,
    activeTheme,
    dailyClaims: sanitizeDailyClaims(obj.dailyClaims),
    decay: sanitizeDecay(obj.decay),
    totalSoldFruits: toNonNegInt(obj.totalSoldFruits, 0),
    totalRecipesSold: toNonNegInt(obj.totalRecipesSold, 0),
    royalHarvestSoldCount: toNonNegInt(obj.royalHarvestSoldCount, 0),
    consecutiveDebtBreaks: toNonNegInt(obj.consecutiveDebtBreaks, 0)
  };
}

function sanitizeSession(raw: unknown): Omit<SessionRecord, 'id'> | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const duration = obj.duration;
  const timestamp = obj.timestamp;

  if (
    typeof duration !== 'number' ||
    !Number.isFinite(duration) ||
    duration < 0 ||
    typeof timestamp !== 'number' ||
    !Number.isFinite(timestamp) ||
    timestamp <= 0
  ) {
    return null;
  }

  const mode = isMode(obj.mode) ? obj.mode : MODE.KIWI;
  const earnedCredit =
    typeof obj.earnedCredit === 'number' && Number.isFinite(obj.earnedCredit)
      ? obj.earnedCredit
      : 0;

  const record: Omit<SessionRecord, 'id'> = {
    mode,
    duration,
    earnedCredit,
    timestamp,
    returnedOnTime: obj.returnedOnTime === true
  };

  if (obj.reachedMaxCredit === true) {
    record.reachedMaxCredit = true;
  }

  return record;
}

function sessionKey(s: Pick<SessionRecord, 'timestamp' | 'duration' | 'mode'>): string {
  return `${s.timestamp}:${s.duration}:${s.mode}`;
}

export class StorageService {
  private db: IDBDatabase | null = null;
  private initPromise: Promise<IDBDatabase> | null = null;

  getUnlockedBadges(): BadgeId[] {
    const raw = safeReadStorage(STORAGE_KEYS.BADGES);
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return [...new Set(parsed.filter(isBadgeId))];
    } catch {
      return [];
    }
  }

  saveUnlockedBadges(badges: BadgeId[]): void {
    const unique = [...new Set(badges.filter(isBadgeId))];
    safeWriteStorage(STORAGE_KEYS.BADGES, JSON.stringify(unique));
  }

  getStats(): CycleStats {
    const raw = safeReadStorage(STORAGE_KEYS.STATS);
    if (!raw) return { perfectCycles: 0, earlyReturns: 0 };
    try {
      return sanitizeStats(JSON.parse(raw));
    } catch {
      return { perfectCycles: 0, earlyReturns: 0 };
    }
  }

  saveStats(stats: CycleStats): void {
    safeWriteStorage(STORAGE_KEYS.STATS, JSON.stringify(sanitizeStats(stats)));
  }

  getMarketState(): MarketState {
    const raw = safeReadStorage(STORAGE_KEYS.MARKET);
    if (!raw) return createDefaultMarketState();
    try {
      return sanitizeMarketState(JSON.parse(raw));
    } catch {
      return createDefaultMarketState();
    }
  }

  saveMarketState(state: MarketState): void {
    safeWriteStorage(STORAGE_KEYS.MARKET, JSON.stringify(sanitizeMarketState(state)));
  }

  async init(): Promise<IDBDatabase> {
    if (this.db) {
      return this.db;
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = () => {
        this.initPromise = null;
        reject(request.error ?? new Error('IndexedDB açılamadı.'));
      };

      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => {
          database.close();
          if (this.db === database) {
            this.db = null;
          }
        };
        this.db = database;
        this.initPromise = null;
        resolve(database);
      };

      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
        }
      };
    });

    return this.initPromise;
  }

  async saveSession(sessionData: Omit<SessionRecord, 'id'>): Promise<SessionRecord> {
    const db = await this.init();
    const record: Omit<SessionRecord, 'id'> = {
      ...sessionData,
      timestamp: Number.isFinite(sessionData.timestamp) ? sessionData.timestamp : Date.now()
    };

    return new Promise<SessionRecord>((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.add(record);

      request.onsuccess = () => {
        resolve({
          ...record,
          id: typeof request.result === 'number' ? request.result : undefined
        });
      };
      request.onerror = () => reject(request.error ?? new Error('Oturum kaydedilemedi.'));
    });
  }

  async getAllSessions(): Promise<SessionRecord[]> {
    const db = await this.init();
    return new Promise<SessionRecord[]>((resolve, reject) => {
      const transaction = db.transaction([STORE_NAME], 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.getAll();

      request.onsuccess = () => {
        const rawList = Array.isArray(request.result) ? request.result : [];
        const sessions: SessionRecord[] = [];
        for (const item of rawList) {
          const sanitized = sanitizeSession(item);
          if (sanitized) {
            const id =
              item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'number'
                ? (item as { id: number }).id
                : undefined;
            sessions.push(id !== undefined ? { ...sanitized, id } : sanitized);
          }
        }
        resolve(sessions);
      };
      request.onerror = () => reject(request.error ?? new Error('Oturumlar okunamadı.'));
    });
  }

  async buildBackupPayload(): Promise<BackupPayload> {
    const sessions = await this.getAllSessions();
    const badges = this.getUnlockedBadges();
    const stats = this.getStats();
    const market = this.getMarketState();

    return {
      appName: 'Kiwidoro',
      version: 2,
      exportDate: new Date().toISOString(),
      sessions,
      badges,
      stats,
      market
    };
  }

  async exportData(): Promise<void> {
    const backupData = await this.buildBackupPayload();
    const dataStr = JSON.stringify(backupData, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const datePart = new Date().toISOString().split('T')[0] ?? 'backup';
    const fileName = `kiwidoro_backup_${datePart}.json`;

    const linkElement = document.createElement('a');
    linkElement.href = url;
    linkElement.download = fileName;
    document.body.appendChild(linkElement);
    linkElement.click();
    document.body.removeChild(linkElement);
    // Defer revokeObjectURL so iOS Safari / mobile browsers finish reading the blob before cleanup
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    safeWriteStorage(STORAGE_KEYS.LAST_BACKUP, Date.now().toString());
  }

  async importData(jsonContent: string | unknown): Promise<{ importedSessions: number }> {
    let parsed: unknown;
    try {
      parsed = typeof jsonContent === 'string' ? JSON.parse(jsonContent) : jsonContent;
    } catch {
      throw new Error('Geçersiz JSON formatı.');
    }

    let rawSessions: unknown[] = [];
    let rawBadges: unknown[] | null = null;
    let rawStats: unknown = null;
    let rawMarket: unknown = null;

    if (Array.isArray(parsed)) {
      rawSessions = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as BackupPayload;
      const hasKnownField =
        obj.sessions !== undefined ||
        obj.badges !== undefined ||
        obj.stats !== undefined ||
        obj.market !== undefined;
      if (!hasKnownField) {
        throw new Error('Yedek dosyasında tanınan veri bulunamadı.');
      }
      if (obj.sessions !== undefined) {
        if (!Array.isArray(obj.sessions)) {
          throw new Error('Geçersiz oturum verisi formatı.');
        }
        rawSessions = obj.sessions;
      }
      if (obj.badges !== undefined) {
        if (!Array.isArray(obj.badges)) {
          throw new Error('Geçersiz rozet verisi formatı.');
        }
        rawBadges = obj.badges;
      }
      if (obj.stats !== undefined) {
        if (obj.stats === null || typeof obj.stats !== 'object' || Array.isArray(obj.stats)) {
          throw new Error('Geçersiz istatistik verisi formatı.');
        }
        rawStats = obj.stats;
      }
      if (obj.market !== undefined) {
        if (obj.market === null || typeof obj.market !== 'object' || Array.isArray(obj.market)) {
          throw new Error('Geçersiz pazar verisi formatı.');
        }
        rawMarket = obj.market;
      }
    } else {
      throw new Error('Geçersiz yedek dosyası formatı.');
    }

    const db = await this.init();
    const existingSessions = await this.getAllSessions();
    const existingKeys = new Set(existingSessions.map(sessionKey));

    const sessionsToInsert: Omit<SessionRecord, 'id'>[] = [];
    for (const item of rawSessions) {
      const sanitized = sanitizeSession(item);
      if (!sanitized) continue;
      const key = sessionKey(sanitized);
      if (!existingKeys.has(key)) {
        existingKeys.add(key);
        sessionsToInsert.push(sanitized);
      }
    }

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME], 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      for (const s of sessionsToInsert) {
        store.add(s);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Yedek verileri kaydedilemedi.'));
      tx.onabort = () => reject(tx.error ?? new Error('Yedekleme işlemi iptal edildi.'));
    });

    if (rawBadges) {
      const currentBadges = this.getUnlockedBadges();
      const importedBadges = rawBadges.filter(isBadgeId);
      this.saveUnlockedBadges([...currentBadges, ...importedBadges]);
    }

    if (rawStats) {
      const currentStats = this.getStats();
      const importedStats = sanitizeStats(rawStats);
      this.saveStats({
        perfectCycles: Math.max(currentStats.perfectCycles, importedStats.perfectCycles),
        earlyReturns: Math.max(currentStats.earlyReturns, importedStats.earlyReturns)
      });
    }

    if (rawMarket) {
      const currentMarket = this.getMarketState();
      const importedMarket = sanitizeMarketState(rawMarket);
      const mergedCapacity = Math.max(currentMarket.basketCapacity, importedMarket.basketCapacity);
      const seenUids = new Set(currentMarket.basket.map((b) => b.uid));
      const mergedBasket = [...currentMarket.basket];
      for (const item of importedMarket.basket) {
        if (mergedBasket.length >= mergedCapacity) break;
        if (!seenUids.has(item.uid)) {
          seenUids.add(item.uid);
          mergedBasket.push(item);
        }
      }

      const mergedThemes = [
        ...new Set<ThemeId>([...currentMarket.unlockedThemes, ...importedMarket.unlockedThemes])
      ];

      const maxNullable = (a: number | null, b: number | null): number | null => {
        if (a === null) return b;
        if (b === null) return a;
        return Math.max(a, b);
      };

      const maxOptional = (a?: number, b?: number): number | undefined => {
        if (a === undefined) return b;
        if (b === undefined) return a;
        return Math.max(a, b);
      };

      const mergedDailyClaims: DailyClaimMap = {};
      const tClaim = maxOptional(currentMarket.dailyClaims.tangerine, importedMarket.dailyClaims.tangerine);
      const gClaim = maxOptional(currentMarket.dailyClaims.grape, importedMarket.dailyClaims.grape);
      const wClaim = maxOptional(currentMarket.dailyClaims.watermelon, importedMarket.dailyClaims.watermelon);
      const dClaim = maxOptional(currentMarket.dailyClaims.dragonfruit, importedMarket.dailyClaims.dragonfruit);
      if (tClaim !== undefined) mergedDailyClaims.tangerine = tClaim;
      if (gClaim !== undefined) mergedDailyClaims.grape = gClaim;
      if (wClaim !== undefined) mergedDailyClaims.watermelon = wClaim;
      if (dClaim !== undefined) mergedDailyClaims.dragonfruit = dClaim;

      const mergedDecay: DecayTimestamps = {
        lastDaytimeSessionAt: maxNullable(
          currentMarket.decay.lastDaytimeSessionAt,
          importedMarket.decay.lastDaytimeSessionAt
        ),
        lastValidSessionAt: maxNullable(
          currentMarket.decay.lastValidSessionAt,
          importedMarket.decay.lastValidSessionAt
        ),
        lastValidSessionDay: maxNullable(
          currentMarket.decay.lastValidSessionDay,
          importedMarket.decay.lastValidSessionDay
        ),
        lastStreakBreakDay: maxNullable(
          currentMarket.decay.lastStreakBreakDay,
          importedMarket.decay.lastStreakBreakDay
        ),
        lastLemonDecayAt: maxNullable(
          currentMarket.decay.lastLemonDecayAt,
          importedMarket.decay.lastLemonDecayAt
        ),
        lastPineappleDecayAt: maxNullable(
          currentMarket.decay.lastPineappleDecayAt,
          importedMarket.decay.lastPineappleDecayAt
        ),
        lastDragonDecayAt: maxNullable(
          currentMarket.decay.lastDragonDecayAt,
          importedMarket.decay.lastDragonDecayAt
        )
      };

      this.saveMarketState({
        ...currentMarket,
        coins: Math.max(currentMarket.coins, importedMarket.coins),
        basketCapacity: mergedCapacity,
        basket: mergedBasket,
        encyclopedia: [
          ...new Set([...currentMarket.encyclopedia, ...importedMarket.encyclopedia])
        ],
        fridgeShields: Math.min(
          MARKET_LIMITS.MAX_SHIELD_STACK,
          Math.max(currentMarket.fridgeShields, importedMarket.fridgeShields)
        ),
        goldenFertilizers: Math.min(
          MARKET_LIMITS.MAX_FERTILIZER_STACK,
          Math.max(currentMarket.goldenFertilizers, importedMarket.goldenFertilizers)
        ),
        unlockedThemes: mergedThemes,
        activeTheme: mergedThemes.includes(importedMarket.activeTheme)
          ? importedMarket.activeTheme
          : currentMarket.activeTheme,
        dailyClaims: mergedDailyClaims,
        decay: mergedDecay,
        totalSoldFruits: Math.max(currentMarket.totalSoldFruits, importedMarket.totalSoldFruits),
        totalRecipesSold: Math.max(currentMarket.totalRecipesSold, importedMarket.totalRecipesSold),
        royalHarvestSoldCount: Math.max(
          currentMarket.royalHarvestSoldCount,
          importedMarket.royalHarvestSoldCount
        ),
        consecutiveDebtBreaks: currentMarket.consecutiveDebtBreaks
      });
    }

    return { importedSessions: sessionsToInsert.length };
  }

  getLastBackupDateStr(): string {
    const raw = safeReadStorage(STORAGE_KEYS.LAST_BACKUP);
    if (!raw) return 'Hiç yedeklenmedi';
    const ts = Number.parseInt(raw, 10);
    if (!Number.isFinite(ts) || ts <= 0) return 'Hiç yedeklenmedi';
    return new Date(ts).toLocaleString('tr-TR');
  }

  resetConnection(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
    this.initPromise = null;
  }
}

export const StorageManager = new StorageService();

import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { MODE } from '../src/core/accrual.ts';
import { STORAGE_KEYS, StorageService } from '../src/core/storage.ts';

describe('StorageService', () => {
  let storage: StorageService;

  beforeEach(async () => {
    localStorage.clear();
    storage = new StorageService();
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase('botanical_flow_db');
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  });

  it('preserves session timestamp on saveSession and deduplicates concurrent init calls', async () => {
    const fixedTimestamp = 1_700_000_000_123;
    await Promise.all([storage.init(), storage.init()]);

    const saved = await storage.saveSession({
      mode: MODE.KIWI,
      duration: 1800,
      earnedCredit: 600,
      timestamp: fixedTimestamp,
      returnedOnTime: true
    });

    expect(saved.timestamp).toBe(fixedTimestamp);
    expect(typeof saved.id).toBe('number');

    const all = await storage.getAllSessions();
    expect(all).toHaveLength(1);
    expect(all[0]!.timestamp).toBe(fixedTimestamp);
  });

  it('validates backup JSON and deduplicates imported sessions', async () => {
    await expect(storage.importData('not json')).rejects.toThrow('Geçersiz JSON formatı.');
    await expect(storage.importData('null')).rejects.toThrow('Geçersiz yedek dosyası formatı.');
    await expect(storage.importData('{}')).rejects.toThrow('Yedek dosyasında tanınan veri bulunamadı.');
    await expect(storage.importData('{"sessions":"bad"}')).rejects.toThrow(
      'Geçersiz oturum verisi formatı.'
    );

    const backup = JSON.stringify({
      appName: 'Kiwidoro',
      version: 1,
      sessions: [
        {
          id: 99,
          mode: 'strawberry',
          duration: 3600,
          earnedCredit: 1800,
          timestamp: 1_700_000_500_000,
          returnedOnTime: true
        },
        {
          // invalid entry should be skipped safely
          mode: 'kiwi',
          duration: -10,
          timestamp: 1_700_000_600_000
        }
      ],
      badges: ['seed_sprout', 'unknown_badge_xyz'],
      stats: { perfectCycles: 4, earlyReturns: 2 }
    });

    const res1 = await storage.importData(backup);
    expect(res1.importedSessions).toBe(1);

    // Re-importing same backup should insert 0 duplicates
    const res2 = await storage.importData(backup);
    expect(res2.importedSessions).toBe(0);

    const all = await storage.getAllSessions();
    expect(all).toHaveLength(1);
    expect(storage.getUnlockedBadges()).toEqual(['seed_sprout']);
    expect(storage.getStats()).toEqual({ perfectCycles: 4, earlyReturns: 2 });
  });

  it('recovers gracefully from corrupted localStorage badge and stats data', () => {
    localStorage.setItem(STORAGE_KEYS.BADGES, '{corrupt');
    localStorage.setItem(STORAGE_KEYS.STATS, '[1,2,3]');
    localStorage.setItem(STORAGE_KEYS.MARKET, 'not-json');
    localStorage.setItem(STORAGE_KEYS.LAST_BACKUP, 'not-a-timestamp');

    expect(storage.getUnlockedBadges()).toEqual([]);
    expect(storage.getStats()).toEqual({ perfectCycles: 0, earlyReturns: 0 });
    expect(storage.getMarketState().basketCapacity).toBe(6);
    expect(storage.getLastBackupDateStr()).toBe('Hiç yedeklenmedi');
  });

  it('imports and merges v2 market backup data safely while sanitizing invalid fields', async () => {
    const v2Backup = JSON.stringify({
      appName: 'Kiwidoro',
      version: 2,
      sessions: [],
      market: {
        coins: 180,
        basketCapacity: 8,
        basket: [
          { uid: 'k1', fruitId: 'kiwi', harvestedAt: 1_700_000_000_000, golden: true },
          { uid: 'bad', fruitId: 'nonexistent', harvestedAt: 1_700_000_000_000 }
        ],
        encyclopedia: ['kiwi', 'dragonfruit', 'invalid_fruit'],
        fridgeShields: 99,
        goldenFertilizers: 2,
        unlockedThemes: ['default', 'golden_seed', 'fake_theme'],
        activeTheme: 'golden_seed',
        dailyClaims: { tangerine: 20500, grape: 20500 },
        decay: {
          lastDaytimeSessionAt: 1_700_000_000_000,
          lastValidSessionAt: 1_700_000_100_000,
          lastValidSessionDay: 20500
        }
      }
    });

    await storage.importData(v2Backup);
    const loaded = storage.getMarketState();
    expect(loaded.coins).toBe(180);
    expect(loaded.basketCapacity).toBe(8);
    expect(loaded.basket).toHaveLength(1);
    expect(loaded.basket[0]!.fruitId).toBe('kiwi');
    expect(loaded.encyclopedia).toEqual(['kiwi', 'dragonfruit']);
    expect(loaded.fridgeShields).toBe(3); // clamped to max stack
    expect(loaded.unlockedThemes).toEqual(['default', 'golden_seed']);
    expect(loaded.activeTheme).toBe('golden_seed');
    expect(loaded.dailyClaims).toEqual({ tangerine: 20500, grape: 20500 });
    expect(loaded.decay.lastValidSessionDay).toBe(20500);
    expect(loaded.decay.lastDaytimeSessionAt).toBe(1_700_000_000_000);
  });
});

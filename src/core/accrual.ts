export const MODE = {
  KIWI: 'kiwi',
  STRAWBERRY: 'strawberry'
} as const;

export type Mode = (typeof MODE)[keyof typeof MODE];

export function isMode(value: unknown): value is Mode {
  return value === MODE.KIWI || value === MODE.STRAWBERRY;
}

export class AccrualEngine {
  static readonly RATES: Record<Mode, number> = {
    kiwi: 1 / 3, // 3 seconds work = 1 second break
    strawberry: 1 / 2 // 2 seconds work = 1 second break
  };

  static readonly MAX_CREDIT = 75 * 60; // 4500 seconds (75 minutes)
  static readonly MIN_CREDIT = -15 * 60; // -900 seconds (-15 minutes)
  static readonly MIN_BREAK_THRESHOLD = 60; // 60 seconds (1 minute)

  /**
   * Clamps break credit within the supported [MIN_CREDIT, MAX_CREDIT] bounds.
   */
  static clampCredit(credit: number): number {
    if (!Number.isFinite(credit)) {
      return 0;
    }
    return Math.max(this.MIN_CREDIT, Math.min(credit, this.MAX_CREDIT));
  }

  /**
   * Calculates the amount of break credit earned for a given work duration.
   */
  static calculateCredit(mode: Mode, workDeltaSec: number): number {
    if (!Number.isFinite(workDeltaSec) || workDeltaSec <= 0) {
      return 0;
    }
    const rate = this.RATES[mode] ?? this.RATES.kiwi;
    return workDeltaSec * rate;
  }
}

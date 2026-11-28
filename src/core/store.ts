import { AccrualEngine, MODE, isMode, type Mode } from './accrual.ts';
import { STORAGE_KEYS } from './storage.ts';

export { MODE, isMode };
export type { Mode };

export const STATUS = {
  IDLE: 'IDLE',
  WORKING: 'WORKING',
  BREAK: 'BREAK'
} as const;

export type Status = (typeof STATUS)[keyof typeof STATUS];

export type ActionType = 'START_WORK' | 'START_BREAK' | 'STOP' | 'SET_MODE' | 'TICK';
export type DebtTier = 120 | 300 | 900;

export interface CompletedCycle {
  mode: Mode;
  duration: number;
  earnedCredit: number;
  timestamp: number;
  returnedOnTime: boolean;
  returnedEarly: boolean;
  fromBreak: boolean;
  reachedMaxCredit: boolean;
  wasStopped: boolean;
  endedInDebt: boolean;
  hadDebtDuringBreak: boolean;
  burnedOut: boolean;
  breakCreditAfter: number;
}

export interface AppState {
  status: Status;
  mode: Mode;
  workMode: Mode;
  breakCredit: number;
  workTime: number;
  breakEndedAlert: boolean;
  debtTiersReached: DebtTier[];
  burnoutAlert: boolean;
  completedCycle: CompletedCycle | null;
}

export type StoreListener = (state: Readonly<AppState>) => void;

interface PersistedActiveSession {
  status: 'WORKING' | 'BREAK';
  workMode: Mode;
  workTime: number;
  sessionEarnedCredit: number;
  sessionPeakNaturalCredit: number;
  purchasedCreditBalance: number;
  hadDebtInCurrentBreak: boolean;
  triggeredDebtTiers: DebtTier[];
  triggeredBurnout: boolean;
  lastTimestamp: number;
}

const BURNOUT_THRESHOLD_SEC = 110 * 60;
const DEBT_TIERS: readonly DebtTier[] = [120, 300, 900];
const MAX_RECOVERY_GAP_MS = 6 * 60 * 60 * 1000; // 6 hours max recovery window after mobile tab kill
const TICK_PERSIST_INTERVAL_MS = 30_000; // Throttle disk writes during active ticking (immediate on transitions/pagehide)

function isDebtTier(value: unknown): value is DebtTier {
  return value === 120 || value === 300 || value === 900;
}

export class Store {
  private state: AppState;
  private listeners: StoreListener[] = [];
  private lastTimestamp: number | null = null;
  private lastPersistAt = 0;
  private sessionEarnedCredit = 0;
  private sessionPeakNaturalCredit = 0;
  private purchasedCreditBalance = 0;
  private hadDebtInCurrentBreak = false;
  private triggeredDebtTiers = new Set<DebtTier>();
  private triggeredBurnout = false;

  constructor(now: number = Date.now()) {
    let savedCredit = 0;
    let savedMode: Mode = MODE.KIWI;
    let recovered: PersistedActiveSession | null = null;

    try {
      const rawCredit = localStorage.getItem(STORAGE_KEYS.BREAK_CREDIT);
      if (rawCredit !== null) {
        const parsed = Number.parseFloat(rawCredit);
        if (Number.isFinite(parsed)) {
          savedCredit = AccrualEngine.clampCredit(parsed);
        }
      }
      const rawMode = localStorage.getItem(STORAGE_KEYS.MODE);
      if (isMode(rawMode)) {
        savedMode = rawMode;
      }

      const rawSession = localStorage.getItem(STORAGE_KEYS.ACTIVE_SESSION);
      if (rawSession) {
        const parsed = JSON.parse(rawSession) as Partial<PersistedActiveSession> | null;
        if (
          parsed &&
          (parsed.status === STATUS.WORKING || parsed.status === STATUS.BREAK) &&
          typeof parsed.lastTimestamp === 'number' &&
          Number.isFinite(parsed.lastTimestamp) &&
          now >= parsed.lastTimestamp &&
          now - parsed.lastTimestamp <= MAX_RECOVERY_GAP_MS
        ) {
          recovered = {
            status: parsed.status,
            workMode: isMode(parsed.workMode) ? parsed.workMode : savedMode,
            workTime:
              typeof parsed.workTime === 'number' &&
              Number.isFinite(parsed.workTime) &&
              parsed.workTime >= 0
                ? parsed.workTime
                : 0,
            sessionEarnedCredit:
              typeof parsed.sessionEarnedCredit === 'number' &&
              Number.isFinite(parsed.sessionEarnedCredit) &&
              parsed.sessionEarnedCredit >= 0
                ? parsed.sessionEarnedCredit
                : 0,
            sessionPeakNaturalCredit:
              typeof parsed.sessionPeakNaturalCredit === 'number' &&
              Number.isFinite(parsed.sessionPeakNaturalCredit) &&
              parsed.sessionPeakNaturalCredit >= 0
                ? Math.min(parsed.sessionPeakNaturalCredit, AccrualEngine.MAX_CREDIT)
                : Math.max(0, savedCredit),
            purchasedCreditBalance:
              typeof parsed.purchasedCreditBalance === 'number' &&
              Number.isFinite(parsed.purchasedCreditBalance) &&
              parsed.purchasedCreditBalance >= 0
                ? parsed.purchasedCreditBalance
                : 0,
            hadDebtInCurrentBreak: parsed.hadDebtInCurrentBreak === true,
            triggeredDebtTiers: Array.isArray(parsed.triggeredDebtTiers)
              ? parsed.triggeredDebtTiers.filter(isDebtTier)
              : [],
            triggeredBurnout: parsed.triggeredBurnout === true,
            lastTimestamp: parsed.lastTimestamp
          };
        } else {
          // Stale (>6h) or corrupt active session snapshot — clear cleanly
          localStorage.removeItem(STORAGE_KEYS.ACTIVE_SESSION);
        }
      }
    } catch {
      // Ignore storage errors in restricted environments
    }

    this.state = {
      status: recovered ? recovered.status : STATUS.IDLE,
      mode: savedMode,
      workMode: recovered ? recovered.workMode : savedMode,
      breakCredit: savedCredit,
      workTime: recovered ? recovered.workTime : 0,
      breakEndedAlert: false,
      debtTiersReached: [],
      burnoutAlert: false,
      completedCycle: null
    };

    if (recovered) {
      this.sessionEarnedCredit = recovered.sessionEarnedCredit;
      this.sessionPeakNaturalCredit = recovered.sessionPeakNaturalCredit;
      this.purchasedCreditBalance = recovered.purchasedCreditBalance;
      this.hadDebtInCurrentBreak = recovered.hadDebtInCurrentBreak;
      this.triggeredDebtTiers = new Set(recovered.triggeredDebtTiers);
      this.triggeredBurnout = recovered.triggeredBurnout;
      this.lastTimestamp = recovered.lastTimestamp;
      this.handleTick(now);
      this.savePersistence(true, now);
    } else {
      this.sessionPeakNaturalCredit = Math.max(0, savedCredit);
    }
  }

  getState(): Readonly<AppState> {
    return {
      ...this.state,
      debtTiersReached: [...this.state.debtTiersReached]
    };
  }

  /**
   * Persists credit, mode, and active session snapshot (throttled on regular ticks; immediate on transitions/pagehide).
   */
  flushPersistence(now: number = Date.now()): void {
    this.savePersistence(true, now);
  }

  private savePersistence(force: boolean, now: number): void {
    if (!force && now - this.lastPersistAt < TICK_PERSIST_INTERVAL_MS) {
      return;
    }
    this.lastPersistAt = now;

    try {
      localStorage.setItem(STORAGE_KEYS.BREAK_CREDIT, this.state.breakCredit.toString());
      localStorage.setItem(STORAGE_KEYS.MODE, this.state.mode);

      if (
        (this.state.status === STATUS.WORKING || this.state.status === STATUS.BREAK) &&
        this.lastTimestamp !== null
      ) {
        const snapshot: PersistedActiveSession = {
          status: this.state.status,
          workMode: this.state.workMode,
          workTime: this.state.workTime,
          sessionEarnedCredit: this.sessionEarnedCredit,
          sessionPeakNaturalCredit: this.sessionPeakNaturalCredit,
          purchasedCreditBalance: this.purchasedCreditBalance,
          hadDebtInCurrentBreak: this.hadDebtInCurrentBreak,
          triggeredDebtTiers: [...this.triggeredDebtTiers],
          triggeredBurnout: this.triggeredBurnout,
          lastTimestamp: this.lastTimestamp
        };
        localStorage.setItem(STORAGE_KEYS.ACTIVE_SESSION, JSON.stringify(snapshot));
      } else {
        localStorage.removeItem(STORAGE_KEYS.ACTIVE_SESSION);
      }
    } catch {
      // Ignore storage errors
    }
  }

  subscribe(listener: StoreListener): () => void {
    this.listeners.push(listener);
    listener(this.getState());
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private notifyAndClearTransient(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
    this.state.breakEndedAlert = false;
    this.state.debtTiersReached = [];
    this.state.burnoutAlert = false;
    this.state.completedCycle = null;
  }

  /**
   * Adds marketplace-purchased break credit STRICTLY while in BREAK status.
   * Deliberately never increases sessionEarnedCredit or sessionPeakNaturalCredit,
   * and never clears hadDebtInCurrentBreak so on_time / battery_full cannot be exploited.
   */
  addPurchasedBreakCredit(seconds: number, now: number = Date.now()): boolean {
    if (this.state.status !== STATUS.BREAK) {
      return false;
    }
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return false;
    }

    const prevCredit = this.state.breakCredit;
    this.handleTick(now);
    const ticked = this.state.breakCredit !== prevCredit;

    if (this.state.breakCredit >= AccrualEngine.MAX_CREDIT) {
      if (ticked) {
        this.savePersistence(true, now);
        this.notifyAndClearTransient();
      }
      return false;
    }

    const nextCredit = Math.min(this.state.breakCredit + seconds, AccrualEngine.MAX_CREDIT);
    const added = nextCredit - this.state.breakCredit;
    if (added <= 0) {
      if (ticked) {
        this.savePersistence(true, now);
        this.notifyAndClearTransient();
      }
      return false;
    }

    this.state.breakCredit = nextCredit;
    this.purchasedCreditBalance += added;
    this.savePersistence(true, now);
    this.notifyAndClearTransient();
    return true;
  }

  dispatch(action: 'START_WORK', payload?: undefined, now?: number): void;
  dispatch(action: 'START_BREAK', payload?: undefined, now?: number): void;
  dispatch(action: 'STOP', payload?: undefined, now?: number): void;
  dispatch(action: 'SET_MODE', payload: Mode, now?: number): void;
  dispatch(action: 'TICK', payload?: undefined, now?: number): void;
  dispatch(action: ActionType, payload?: Mode, now: number = Date.now()): void {
    let forcePersist = true;

    switch (action) {
      case 'START_WORK': {
        if (this.state.status === STATUS.WORKING) {
          return;
        }
        if (this.state.status === STATUS.BREAK) {
          this.handleTick(now);
          const cleanOnTime = !this.hadDebtInCurrentBreak && this.state.breakCredit >= 0;
          this.state.completedCycle = {
            mode: this.state.workMode,
            duration: this.state.workTime,
            earnedCredit: this.sessionEarnedCredit,
            timestamp: now,
            returnedOnTime: cleanOnTime,
            returnedEarly: cleanOnTime && this.state.breakCredit > 0,
            fromBreak: true,
            reachedMaxCredit: this.sessionPeakNaturalCredit >= AccrualEngine.MAX_CREDIT,
            wasStopped: false,
            endedInDebt: this.state.breakCredit < 0,
            hadDebtDuringBreak: this.hadDebtInCurrentBreak,
            burnedOut: this.triggeredBurnout,
            breakCreditAfter: this.state.breakCredit
          };
        }
        this.state.status = STATUS.WORKING;
        this.state.workMode = this.state.mode;
        this.state.workTime = 0;
        this.sessionEarnedCredit = 0;
        this.sessionPeakNaturalCredit = Math.max(
          0,
          this.state.breakCredit - this.purchasedCreditBalance
        );
        this.hadDebtInCurrentBreak = false;
        this.triggeredDebtTiers.clear();
        this.triggeredBurnout = false;
        this.lastTimestamp = now;
        break;
      }

      case 'START_BREAK': {
        if (this.state.status !== STATUS.WORKING) {
          return;
        }
        this.handleTick(now);
        if (this.state.breakCredit < AccrualEngine.MIN_BREAK_THRESHOLD) {
          return;
        }
        this.state.status = STATUS.BREAK;
        this.hadDebtInCurrentBreak = false;
        this.triggeredDebtTiers.clear();
        this.lastTimestamp = now;
        break;
      }

      case 'STOP': {
        if (this.state.status === STATUS.IDLE) {
          return;
        }
        this.handleTick(now);
        const wasBreak = this.state.status === STATUS.BREAK;
        const cleanOnTime = wasBreak && !this.hadDebtInCurrentBreak && this.state.breakCredit >= 0;
        this.state.completedCycle = {
          mode: this.state.workMode,
          duration: this.state.workTime,
          earnedCredit: this.sessionEarnedCredit,
          timestamp: now,
          returnedOnTime: cleanOnTime,
          returnedEarly: false,
          fromBreak: wasBreak,
          reachedMaxCredit: this.sessionPeakNaturalCredit >= AccrualEngine.MAX_CREDIT,
          wasStopped: true,
          endedInDebt: this.state.breakCredit < 0,
          hadDebtDuringBreak: wasBreak && this.hadDebtInCurrentBreak,
          burnedOut: this.triggeredBurnout,
          breakCreditAfter: this.state.breakCredit
        };
        this.state.status = STATUS.IDLE;
        this.state.workTime = 0;
        this.sessionEarnedCredit = 0;
        this.sessionPeakNaturalCredit = Math.max(
          0,
          this.state.breakCredit - this.purchasedCreditBalance
        );
        this.hadDebtInCurrentBreak = false;
        this.triggeredDebtTiers.clear();
        this.triggeredBurnout = false;
        this.lastTimestamp = null;
        break;
      }

      case 'SET_MODE': {
        if (!isMode(payload) || this.state.mode === payload) {
          return;
        }
        if (this.state.status === STATUS.WORKING) {
          this.handleTick(now);
          this.state.workMode = payload;
        }
        this.state.mode = payload;
        break;
      }

      case 'TICK': {
        if (this.state.status === STATUS.IDLE || this.lastTimestamp === null) {
          return;
        }
        forcePersist = false;
        this.handleTick(now);
        if (
          this.state.breakEndedAlert ||
          this.state.burnoutAlert ||
          this.state.debtTiersReached.length > 0
        ) {
          forcePersist = true;
        }
        break;
      }
    }

    this.savePersistence(forcePersist, now);
    this.notifyAndClearTransient();
  }

  private handleTick(now: number): void {
    if (this.state.status === STATUS.IDLE || this.lastTimestamp === null) {
      return;
    }

    const deltaSec = (now - this.lastTimestamp) / 1000;
    this.lastTimestamp = now;

    if (!Number.isFinite(deltaSec) || deltaSec <= 0) {
      return;
    }

    if (this.state.status === STATUS.WORKING) {
      this.state.workTime += deltaSec;
      const earned = AccrualEngine.calculateCredit(this.state.mode, deltaSec);
      this.sessionEarnedCredit += earned;
      this.state.breakCredit = AccrualEngine.clampCredit(this.state.breakCredit + earned);
      const naturalCredit = Math.max(0, this.state.breakCredit - this.purchasedCreditBalance);
      if (naturalCredit > this.sessionPeakNaturalCredit) {
        this.sessionPeakNaturalCredit = naturalCredit;
      }
      if (!this.triggeredBurnout && this.state.workTime >= BURNOUT_THRESHOLD_SEC) {
        this.triggeredBurnout = true;
        this.state.burnoutAlert = true;
      }
    } else if (this.state.status === STATUS.BREAK) {
      const prevCredit = this.state.breakCredit;
      this.state.breakCredit = AccrualEngine.clampCredit(this.state.breakCredit - deltaSec);
      this.purchasedCreditBalance = Math.max(0, this.purchasedCreditBalance - deltaSec);

      if (this.state.breakCredit <= 0) {
        this.hadDebtInCurrentBreak = true;
      }
      if (prevCredit > 0 && this.state.breakCredit <= 0) {
        this.state.breakEndedAlert = true;
      }

      // Record all newly crossed debt tiers once per break (handles long background wakes)
      for (const tier of DEBT_TIERS) {
        if (!this.triggeredDebtTiers.has(tier) && this.state.breakCredit <= -tier) {
          this.triggeredDebtTiers.add(tier);
          this.state.debtTiersReached.push(tier);
        }
      }
    }
  }
}

export const store = new Store();

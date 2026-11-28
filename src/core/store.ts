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

const BURNOUT_THRESHOLD_SEC = 110 * 60;
const DEBT_TIERS: readonly DebtTier[] = [120, 300, 900];

export class Store {
  private state: AppState;
  private listeners: StoreListener[] = [];
  private lastTimestamp: number | null = null;
  private sessionEarnedCredit = 0;
  private sessionPeakNaturalCredit = 0;
  private purchasedCreditBalance = 0;
  private hadDebtInCurrentBreak = false;
  private triggeredDebtTiers = new Set<DebtTier>();
  private triggeredBurnout = false;

  constructor() {
    let savedCredit = 0;
    let savedMode: Mode = MODE.KIWI;

    try {
      const rawCredit = localStorage.getItem(STORAGE_KEYS.BREAK_CREDIT);
      if (rawCredit !== null) {
        const parsed = Number.parseFloat(rawCredit);
        if (Number.isFinite(parsed)) {
          savedCredit = Math.min(parsed, AccrualEngine.MAX_CREDIT);
        }
      }
      const rawMode = localStorage.getItem(STORAGE_KEYS.MODE);
      if (isMode(rawMode)) {
        savedMode = rawMode;
      }
    } catch {
      // Ignore storage errors in restricted environments
    }

    this.state = {
      status: STATUS.IDLE,
      mode: savedMode,
      workMode: savedMode,
      breakCredit: savedCredit,
      workTime: 0,
      breakEndedAlert: false,
      debtTiersReached: [],
      burnoutAlert: false,
      completedCycle: null
    };
    this.sessionPeakNaturalCredit = savedCredit;
  }

  getState(): Readonly<AppState> {
    return {
      ...this.state,
      debtTiersReached: [...this.state.debtTiersReached]
    };
  }

  private savePersistence(): void {
    try {
      localStorage.setItem(STORAGE_KEYS.BREAK_CREDIT, this.state.breakCredit.toString());
      localStorage.setItem(STORAGE_KEYS.MODE, this.state.mode);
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
   * Deliberately never increases sessionEarnedCredit or sessionPeakCredit,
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
        this.savePersistence();
        this.notifyAndClearTransient();
      }
      return false;
    }

    const nextCredit = Math.min(this.state.breakCredit + seconds, AccrualEngine.MAX_CREDIT);
    const added = nextCredit - this.state.breakCredit;
    if (added <= 0) {
      if (ticked) {
        this.savePersistence();
        this.notifyAndClearTransient();
      }
      return false;
    }

    this.state.breakCredit = nextCredit;
    this.purchasedCreditBalance += added;
    this.savePersistence();
    this.notifyAndClearTransient();
    return true;
  }

  dispatch(action: 'START_WORK', payload?: undefined, now?: number): void;
  dispatch(action: 'START_BREAK', payload?: undefined, now?: number): void;
  dispatch(action: 'STOP', payload?: undefined, now?: number): void;
  dispatch(action: 'SET_MODE', payload: Mode, now?: number): void;
  dispatch(action: 'TICK', payload?: undefined, now?: number): void;
  dispatch(action: ActionType, payload?: Mode, now: number = Date.now()): void {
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
        this.handleTick(now);
        break;
      }
    }

    this.savePersistence();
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
      this.state.breakCredit = Math.min(
        this.state.breakCredit + earned,
        AccrualEngine.MAX_CREDIT
      );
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
      this.state.breakCredit -= deltaSec;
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

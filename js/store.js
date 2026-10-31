import { AccrualEngine } from './accrual.js';

export const STATUS = {
    IDLE: 'IDLE',
    WORKING: 'WORKING',
    BREAK: 'BREAK'
};

export const MODE = {
    KIWI: 'kiwi',
    STRAWBERRY: 'strawberry'
};

class Store {
    constructor() {
        let savedCredit = 0;
        let savedMode = MODE.KIWI;
        try {
            const rawCredit = localStorage.getItem('bf_break_credit');
            if (rawCredit !== null) savedCredit = parseFloat(rawCredit);
            const rawMode = localStorage.getItem('bf_mode');
            if (rawMode === MODE.KIWI || rawMode === MODE.STRAWBERRY) savedMode = rawMode;
        } catch (e) {}

        this.state = {
            status: STATUS.IDLE,
            mode: savedMode,
            breakCredit: isNaN(savedCredit) ? 0 : savedCredit, // In seconds
            workTime: 0, // In seconds for current session
            lastCompletedWorkTime: 0,
            breakEndedAlert: false
        };
        this.listeners = [];
        this.lastTimestamp = null;
    }

    savePersistence() {
        try {
            localStorage.setItem('bf_break_credit', this.state.breakCredit.toString());
            localStorage.setItem('bf_mode', this.state.mode);
        } catch (e) {}
    }

    subscribe(listener) {
        this.listeners.push(listener);
        // Initial notification
        listener(this.state);
        return () => {
            this.listeners = this.listeners.filter(l => l !== listener);
        };
    }

    notify() {
        this.listeners.forEach(l => l(this.state));
    }

    dispatch(action, payload) {
        const now = Date.now();
        
        switch (action) {
            case 'START_WORK':
                if (this.state.status !== STATUS.WORKING) {
                    if (this.state.status === STATUS.BREAK) {
                        this.state.lastCompletedWorkTime = this.state.workTime;
                    }
                    this.state.status = STATUS.WORKING;
                    this.lastTimestamp = now;
                    this.state.workTime = 0; // Reset work time for the new session, credit remains
                }
                break;
                
            case 'START_BREAK':
                if (this.state.status !== STATUS.BREAK && this.state.breakCredit >= AccrualEngine.MIN_BREAK_THRESHOLD) {
                    this.state.status = STATUS.BREAK;
                    this.lastTimestamp = now;
                    // workTime is preserved during break so the duration of the work session is not lost
                }
                break;
                
            case 'STOP':
                this.state.status = STATUS.IDLE;
                this.lastTimestamp = null;
                break;
                
            case 'SET_MODE':
                this.state.mode = payload;
                break;
                
            case 'TICK':
                this.handleTick(now);
                break;
        }
        this.savePersistence();
        this.notify();
    }

    handleTick(now) {
        if (this.state.status === STATUS.IDLE || !this.lastTimestamp) return;

        const deltaSec = (now - this.lastTimestamp) / 1000;
        this.lastTimestamp = now;

        if (this.state.status === STATUS.WORKING) {
            this.state.workTime += deltaSec;
            const newCredit = AccrualEngine.calculateCredit(this.state.mode, deltaSec);
            this.state.breakCredit = Math.min(this.state.breakCredit + newCredit, AccrualEngine.MAX_CREDIT);
        } else if (this.state.status === STATUS.BREAK) {
            const prevCredit = this.state.breakCredit;
            this.state.breakCredit -= deltaSec;
            if (prevCredit > 0 && this.state.breakCredit <= 0) {
                this.state.breakEndedAlert = true;
            }
        }
    }
}

export const store = new Store();

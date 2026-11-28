export class HardwareService {
  private audioCtx: AudioContext | null = null;
  private wakeLock: WakeLockSentinel | null = null;
  private wakeLockRequesting = false;
  private suspendTimeout: ReturnType<typeof setTimeout> | null = null;
  private shouldKeepAwake = false;
  private initialized = false;

  init(): void {
    if (this.initialized) return;
    this.initialized = true;
    this.setupAudio();
    this.setupWakeLock();
  }

  private createAudioContext(): AudioContext | null {
    const AudioContextClass = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioContextClass) return null;
    try {
      return new AudioContextClass();
    } catch {
      return null;
    }
  }

  private setupAudio(): void {
    const initAudio = (): void => {
      if (!this.audioCtx) {
        this.audioCtx = this.createAudioContext();
        // Unlock iOS WebKit audio session with a silent 1-sample buffer, then immediately
        // suspend so the hardware Audio DSP consumes 0% battery until playChime() runs.
        if (this.audioCtx) {
          try {
            const silent = this.audioCtx.createBuffer(1, 1, 22050);
            const src = this.audioCtx.createBufferSource();
            src.buffer = silent;
            src.connect(this.audioCtx.destination);
            src.start(0);
          } catch {
            // Ignore unlock errors
          }
          setTimeout(() => {
            if (this.audioCtx && this.audioCtx.state === 'running' && this.suspendTimeout === null) {
              this.audioCtx.suspend().catch(() => {});
            }
          }, 80);
        }
      }
      document.removeEventListener('pointerdown', initAudio);
      document.removeEventListener('click', initAudio);
    };

    document.addEventListener('pointerdown', initAudio, { once: true });
    document.addEventListener('click', initAudio, { once: true });
  }

  async playChime(): Promise<void> {
    try {
      if (!this.audioCtx) {
        this.audioCtx = this.createAudioContext();
      }
      if (!this.audioCtx) return;

      if (this.suspendTimeout !== null) {
        clearTimeout(this.suspendTimeout);
        this.suspendTimeout = null;
      }

      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }

      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      const now = this.audioCtx.currentTime;

      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now); // A5

      gain.gain.setValueAtTime(0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

      osc.connect(gain);
      gain.connect(this.audioCtx.destination);

      osc.start();
      osc.stop(now + 0.5);

      // Ses bittikten sonra ses yongasının pil tüketimini durdurmak için suspend et
      this.suspendTimeout = setTimeout(() => {
        if (this.audioCtx && this.audioCtx.state === 'running') {
          this.audioCtx.suspend().catch(() => {});
        }
        this.suspendTimeout = null;
      }, 600);
    } catch (err) {
      console.warn('Audio chime error:', err);
    }
  }

  async requestWakeLock(): Promise<void> {
    if (
      this.wakeLock ||
      this.wakeLockRequesting ||
      !this.shouldKeepAwake ||
      !('wakeLock' in navigator) ||
      document.visibilityState !== 'visible'
    ) {
      return;
    }

    this.wakeLockRequesting = true;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      if (!this.shouldKeepAwake) {
        await sentinel.release().catch(() => {});
        this.wakeLock = null;
        return;
      }
      this.wakeLock = sentinel;
      sentinel.addEventListener('release', () => {
        if (this.wakeLock === sentinel) {
          this.wakeLock = null;
        }
      });
    } catch (err) {
      this.wakeLock = null;
      const e = err as { name?: string; message?: string };
      console.warn(`Wake Lock error: ${e.name ?? 'Unknown'}, ${e.message ?? ''}`);
    } finally {
      this.wakeLockRequesting = false;
    }
  }

  async releaseWakeLock(): Promise<void> {
    if (!this.wakeLock) return;
    const sentinel = this.wakeLock;
    this.wakeLock = null;
    try {
      await sentinel.release();
    } catch {
      // Already released
    }
  }

  setAwakeMode(active: boolean): void {
    const changed = this.shouldKeepAwake !== active;
    this.shouldKeepAwake = active;

    if (active) {
      if (changed && !this.wakeLock) {
        void this.requestWakeLock();
      }
    } else if (changed || this.wakeLock) {
      void this.releaseWakeLock();
    }
  }

  private setupWakeLock(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.shouldKeepAwake && !this.wakeLock) {
        void this.requestWakeLock();
      }
    });
  }

  triggerVibration(element?: HTMLElement | null): void {
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate(150);
    } else if (element) {
      element.classList.remove('haptic-pulse');
      void element.offsetWidth;
      element.classList.add('haptic-pulse');
    }
  }
}

export const HardwareManager = new HardwareService();

export const HardwareManager = {
    audioCtx: null,
    wakeLock: null,
    suspendTimeout: null,

    init() {
        this.setupAudio();
        this.setupWakeLock();
    },

    shouldKeepAwake: false,

    setupAudio() {
        const initAudio = () => {
            if (!this.audioCtx) {
                const AudioContextClass = window.AudioContext || window.webkitAudioContext;
                if (AudioContextClass) {
                    this.audioCtx = new AudioContextClass();
                }
            }
            document.removeEventListener('pointerdown', initAudio);
            document.removeEventListener('click', initAudio);
        };
        // İlk etkileşimde AudioContext başlat
        document.addEventListener('pointerdown', initAudio, { once: true });
        document.addEventListener('click', initAudio, { once: true });
    },

    async playChime() {
        try {
            if (!this.audioCtx) {
                const AudioContextClass = window.AudioContext || window.webkitAudioContext;
                if (AudioContextClass) {
                    this.audioCtx = new AudioContextClass();
                }
            }
            if (!this.audioCtx) return;

            if (this.suspendTimeout) {
                clearTimeout(this.suspendTimeout);
                this.suspendTimeout = null;
            }

            if (this.audioCtx.state === 'suspended') {
                await this.audioCtx.resume();
            }

            const osc = this.audioCtx.createOscillator();
            const gain = this.audioCtx.createGain();
            
            osc.type = 'sine';
            osc.frequency.setValueAtTime(880, this.audioCtx.currentTime); // A5 notası
            
            gain.gain.setValueAtTime(0.1, this.audioCtx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, this.audioCtx.currentTime + 0.5);
            
            osc.connect(gain);
            gain.connect(this.audioCtx.destination);
            
            osc.start();
            osc.stop(this.audioCtx.currentTime + 0.5);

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
    },

    async requestWakeLock() {
        if ('wakeLock' in navigator && document.visibilityState === 'visible') {
            try {
                this.wakeLock = await navigator.wakeLock.request('screen');
                this.wakeLock.addEventListener('release', () => {
                    this.wakeLock = null;
                });
            } catch (err) {
                this.wakeLock = null;
                console.warn(`Wake Lock error: ${err.name}, ${err.message}`);
            }
        }
    },

    async releaseWakeLock() {
        if (this.wakeLock) {
            try {
                await this.wakeLock.release();
            } catch (e) {}
            this.wakeLock = null;
        }
    },

    setAwakeMode(active) {
        this.shouldKeepAwake = active;
        if (active) {
            if (!this.wakeLock) this.requestWakeLock();
        } else {
            this.releaseWakeLock();
        }
    },

    setupWakeLock() {
        // Sekme tekrar öne geldiğinde kilit düşmüşse ve seans aktifse yeniden iste
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && this.shouldKeepAwake && !this.wakeLock) {
                this.requestWakeLock();
            }
        });
    },

    triggerVibration(element) {
        if (navigator.vibrate) {
            // Destekleyen cihazlarda fiziksel titreşim
            navigator.vibrate(150);
        } else if (element) {
            // iOS Safari gibi desteklemeyenlerde görsel parlama (fallback)
            element.classList.remove('haptic-pulse');
            // DOM güncellemesini zorlamak için ufak bir hile (reflow)
            void element.offsetWidth;
            element.classList.add('haptic-pulse');
        }
    }
};

import { store, STATUS, MODE } from './store.js';
import { AccrualEngine } from './accrual.js';
import { HardwareManager } from './hardware.js';
import { StorageManager } from './storage.js';
import { BadgeEngine, BADGES } from './badges.js';

// DOM Elements
const el = {
    btnWork: document.getElementById('btn-work'),
    btnBreak: document.getElementById('btn-break'),
    btnStop: document.getElementById('btn-stop'),
    modeInputs: document.querySelectorAll('input[name="mode"]'),
    timeDisplay: document.getElementById('time-display'),
    creditDisplay: document.getElementById('credit-display'),
    seedContainer: document.getElementById('seed-container'),
    
    // Backup UI
    backupReminder: document.getElementById('backup-reminder'),
    lastBackupDate: document.getElementById('last-backup-date'),
    btnExport: document.getElementById('btn-export'),
    btnImport: document.getElementById('btn-import'),
    inputImport: document.getElementById('input-import'),
    btnCloseBackup: document.getElementById('btn-close-backup'),
    
    // FAZ 3: Showcase & Ambient
    btnShowcase: document.getElementById('btn-showcase'),
    badgeShowcase: document.getElementById('badge-showcase'),
    badgeList: document.getElementById('badge-list'),
    btnCloseShowcase: document.getElementById('btn-close-showcase'),
    badgeNotification: document.getElementById('badge-notification'),
    newBadgesContainer: document.getElementById('new-badges-container'),
    ambientHud: document.getElementById('ambient-hud'),
    ambientTime: document.getElementById('ambient-time'),
    ambientStatus: document.getElementById('ambient-status'),
    mainCard: document.querySelector('.glass-card'),
    
    // UI Images
    uiModeIcon: document.getElementById('ui-mode-icon'),
    ambientModeIcon: document.getElementById('ambient-mode-icon')
};

// Start Hardware Subsystem
HardwareManager.init();

// Tick orchestrator (1 Hz)
setInterval(() => {
    store.dispatch('TICK');
}, 1000);

// Helper to format seconds to [M]M:SS or [H]H:MM:SS
function formatTime(seconds) {
    const isNegative = seconds < 0;
    const absSec = Math.floor(Math.abs(seconds));
    
    const h = Math.floor(absSec / 3600);
    const m = Math.floor((absSec % 3600) / 60);
    const s = absSec % 60;
    
    const mm = m.toString().padStart(2, '0');
    const ss = s.toString().padStart(2, '0');
    const hh = h > 0 ? `${h.toString().padStart(2, '0')}:` : '';
    
    const formatted = `${hh}${mm}:${ss}`;
    return isNegative ? `-${formatted}` : formatted;
}

// FAZ 3: State trackers
let lastStatus = STATUS.IDLE;
let returnedOnTime = false;
let ambientMode = false;

// Render cache for DOM optimizations (prevents unnecessary reflows & paints)
let domCache = {
    mode: null,
    status: null,
    timeText: null,
    creditText: null,
    isDebt: null,
    fillPercent: null,
    canBreak: null,
    ambientTimeText: null,
    ambientStatusText: null
};

function resetRenderCache() {
    domCache = {
        mode: null,
        status: null,
        timeText: null,
        creditText: null,
        isDebt: null,
        fillPercent: null,
        canBreak: null,
        ambientTimeText: null,
        ambientStatusText: null
    };
}

// Ambient HUD helpers and synchronization
function exitAmbientMode() {
    if (!ambientMode) return;
    ambientMode = false;
    el.ambientHud.style.display = 'none';
    el.mainCard.style.display = 'flex';
    el.mainCard.style.opacity = '1';
    el.mainCard.style.pointerEvents = 'auto';
    el.btnShowcase.style.display = 'block';
    
    try {
        if (document.fullscreenElement && document.exitFullscreen) {
            document.exitFullscreen();
        } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
            document.webkitExitFullscreen();
        }
    } catch (e) {}
    
    resetRenderCache();
    store.notify();
}

function enterAmbientMode() {
    if (ambientMode) return;
    ambientMode = true;
    HardwareManager.triggerVibration();
    el.ambientHud.style.display = 'flex';
    el.mainCard.style.display = 'none';
    el.btnShowcase.style.display = 'none';
    
    try {
        if (document.documentElement.requestFullscreen) {
            document.documentElement.requestFullscreen();
        } else if (document.documentElement.webkitRequestFullscreen) {
            document.documentElement.webkitRequestFullscreen();
        }
    } catch (e) {}
    
    resetRenderCache();
    store.notify();
}

// Double click for Ambient HUD toggle
document.addEventListener('dblclick', (e) => {
    if (e.target.closest('button') || e.target.closest('input') || e.target.closest('label') || e.target.closest('.showcase-modal') || e.target.closest('.backup-reminder')) return;
    
    if (ambientMode) {
        exitAmbientMode();
    } else {
        enterAmbientMode();
    }
});

// Click on Ambient HUD to exit on desktop/mobile
el.ambientHud.addEventListener('click', () => {
    exitAmbientMode();
});

// Sync when user exits fullscreen via ESC key or system gesture
const handleFullscreenChange = () => {
    const isFullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement);
    if (!isFullscreen && ambientMode) {
        exitAmbientMode();
    }
};
document.addEventListener('fullscreenchange', handleFullscreenChange);
document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

// Render Badge Showcase and Heatmap
async function renderShowcase() {
    const unlocked = JSON.parse(localStorage.getItem('bf_badges') || '[]');
    el.badgeList.innerHTML = '';
    
    Object.values(BADGES).forEach(badge => {
        const isUnlocked = unlocked.includes(badge.id);
        const div = document.createElement('div');
        div.className = `badge-item ${isUnlocked ? 'unlocked' : ''}`;
        div.innerHTML = `
            <div class="badge-icon">${badge.icon}</div>
            <div class="badge-name">${badge.name}</div>
            <div class="badge-desc">${badge.description}</div>
        `;
        el.badgeList.appendChild(div);
    });

    // FAZ 5: Heatmap Rendering
    const heatmapGrid = document.getElementById('heatmap-grid');
    if (heatmapGrid) {
        heatmapGrid.innerHTML = '';
        const allSessions = await StorageManager.getAllSessions();
        
        // Takvim dizisi (son 30 gün)
        const today = new Date();
        today.setHours(0,0,0,0);
        
        const dayMap = {};
        allSessions.forEach(s => {
            const d = new Date(s.timestamp);
            d.setHours(0,0,0,0);
            const ts = d.getTime();
            dayMap[ts] = (dayMap[ts] || 0) + s.duration;
        });

        // 30 günü oluştur
        for (let i = 29; i >= 0; i--) {
            const day = new Date(today);
            day.setDate(today.getDate() - i);
            day.setHours(0, 0, 0, 0);
            const ts = day.getTime();
            const duration = dayMap[ts] || 0;
            
            const cell = document.createElement('div');
            cell.className = 'heatmap-cell';
            const dk = Math.floor(duration / 60);
            cell.title = `${day.toLocaleDateString('tr-TR')}: ${dk} dk`;
            
            let intensity = 0;
            if (duration > 0 && duration <= 60 * 60) intensity = 1;
            else if (duration > 60 * 60 && duration <= 2 * 3600) intensity = 2;
            else if (duration > 2 * 3600) intensity = 3;
            
            cell.setAttribute('data-intensity', intensity);
            heatmapGrid.appendChild(cell);
        }
    }
}
renderShowcase();

async function processSessionCompletion(sessionData) {
    if (!sessionData.duration || sessionData.duration < 5) return;
    try {
        await StorageManager.saveSession(sessionData);
        const allSessions = await StorageManager.getAllSessions();
        const newlyUnlocked = BadgeEngine.evaluateSession(sessionData, allSessions);
        const previouslyUnlocked = JSON.parse(localStorage.getItem('bf_badges') || '[]');
        
        let newBadges = [];
        newlyUnlocked.forEach(bId => {
            if (!previouslyUnlocked.includes(bId)) {
                previouslyUnlocked.push(bId);
                newBadges.push(bId);
            }
        });

        if (newBadges.length > 0) {
            localStorage.setItem('bf_badges', JSON.stringify(previouslyUnlocked));
            
            // Bildirim UI
            el.newBadgesContainer.innerHTML = newBadges.map(id => `
                <div style="text-align:center;">
                    <div style="font-size:2rem;">${BADGES[id].icon}</div>
                    <div style="font-size:0.8rem; color:#fff;">${BADGES[id].name}</div>
                </div>
            `).join('');
            
            el.badgeNotification.style.display = 'block';
            HardwareManager.triggerVibration();
            setTimeout(() => el.badgeNotification.style.display = 'none', 5000);
            
            renderShowcase();
        }
    } catch (err) {
        console.error('Session processing error:', err);
    }
}

// Bindings to Reaktif Store

store.subscribe((state) => {
    // Donanım uyku kilidi: sadece aktif çalışmada/molada veya ambiyans modunda ekran açık tutulur
    HardwareManager.setAwakeMode(state.status !== STATUS.IDLE || ambientMode);

    // Mola süresi bittiğinde (borca girdiğinde) ses ve titreşimle uyar
    if (state.breakEndedAlert) {
        HardwareManager.playChime();
        HardwareManager.triggerVibration();
        state.breakEndedAlert = false;
    }

    // Mola bitip çalışmaya dönüldüğünde döngü tamamlandı
    if (lastStatus === STATUS.BREAK && state.status !== STATUS.BREAK) {
        const wasOnTime = state.breakCredit >= 0;
        
        if (state.status === STATUS.WORKING) {
            let stats = JSON.parse(localStorage.getItem('bf_stats') || '{"perfectCycles": 0, "earlyReturns": 0}');
            if (state.breakCredit > 0) {
                stats.earlyReturns += 1;
            }
            if (wasOnTime) {
                stats.perfectCycles += 1;
            } else {
                stats.perfectCycles = 0; // Streak broken
            }
            localStorage.setItem('bf_stats', JSON.stringify(stats));

            // Moladan önceki çalışma süresini oturum olarak kaydet ve rozetleri hemen değerlendir
            const completedWork = state.lastCompletedWorkTime || state.workTime;
            if (completedWork && completedWork > 0) {
                const sessionData = {
                    mode: state.mode,
                    duration: completedWork,
                    earnedCredit: state.breakCredit,
                    timestamp: Date.now(),
                    returnedOnTime: wasOnTime
                };
                processSessionCompletion(sessionData);
            }
        }
    }

    // Seans durdurulduğunda (WORKING veya BREAK -> IDLE)
    if (lastStatus !== STATUS.IDLE && state.status === STATUS.IDLE) {
        if (ambientMode) {
            exitAmbientMode();
        }
        HardwareManager.playChime();
        el.lastBackupDate.textContent = StorageManager.getLastBackupDateStr();
        el.backupReminder.style.display = 'flex';
        
        // Mola halindeyken durdurulduysa workTime korunmuştur; çalışırken durdurulduysa o anki workTime'dır
        const workDuration = state.workTime > 0 ? state.workTime : (state.lastCompletedWorkTime || 0);
        const sessionData = {
            mode: state.mode,
            duration: workDuration, 
            earnedCredit: state.breakCredit,
            timestamp: Date.now(),
            returnedOnTime: (lastStatus === STATUS.BREAK) ? (state.breakCredit >= 0) : false
        };
        
        processSessionCompletion(sessionData);
    }
    lastStatus = state.status;

    // 1. Theme update & Mode icons (sadece mod değiştiğinde DOM güncellenir)
    if (domCache.mode !== state.mode) {
        document.body.className = state.mode;
        const modeImage = state.mode === 'kiwi' ? 'kiwi.png' : 'strawberry.png';
        el.uiModeIcon.src = modeImage;
        el.ambientModeIcon.src = modeImage;
        
        el.modeInputs.forEach(input => {
            input.checked = (input.value === state.mode);
        });
        domCache.mode = state.mode;
    }

    // 2. Ambient Mode branch (Kart gizliyken ana kart bileşenlerine dokunulmaz)
    if (ambientMode) {
        const timeToDisplay = state.status === STATUS.WORKING ? state.workTime : state.breakCredit;
        const ambientTimeStr = formatTime(timeToDisplay);
        if (domCache.ambientTimeText !== ambientTimeStr) {
            el.ambientTime.textContent = ambientTimeStr;
            domCache.ambientTimeText = ambientTimeStr;
        }

        const modeText = state.mode === 'kiwi' ? '🥝 Kivi' : '🍓 Çilek';
        const ambientStatusStr = `${modeText} • ${state.status}`;
        if (domCache.ambientStatusText !== ambientStatusStr) {
            el.ambientStatus.textContent = ambientStatusStr;
            domCache.ambientStatusText = ambientStatusStr;
        }
        return; // Ambient moddayken ana kart hesaplamaları baypas edilir, CPU/GPU tasarrufu sağlanır
    }

    // 3. Main displays (Normal mod - sadece değer değiştiğinde DOM güncellenir)
    let timeStr = '00:00';
    if (state.status === STATUS.WORKING) {
        timeStr = formatTime(state.workTime);
    } else if (state.status === STATUS.BREAK) {
        timeStr = 'MOLA';
    }
    if (domCache.timeText !== timeStr) {
        el.timeDisplay.textContent = timeStr;
        domCache.timeText = timeStr;
    }

    const creditStr = `Kredi: ${formatTime(state.breakCredit)}`;
    if (domCache.creditText !== creditStr) {
        el.creditDisplay.textContent = creditStr;
        domCache.creditText = creditStr;
    }

    const isDebt = state.breakCredit < 0;
    if (domCache.isDebt !== isDebt) {
        el.creditDisplay.classList.toggle('debt', isDebt);
        domCache.isDebt = isDebt;
    }

    // 4. Seed Capsule Fill Level (Yalnızca tam yüzde değiştiğinde reflow tetikler)
    const fillPercent = Math.max(0, Math.min(100, (state.breakCredit / AccrualEngine.MAX_CREDIT) * 100)).toFixed(1);
    if (domCache.fillPercent !== fillPercent) {
        el.seedContainer.style.setProperty('--fill-percent', `${fillPercent}%`);
        domCache.fillPercent = fillPercent;
    }

    // 5. Button Visibility & State (Sadece durum veya mola eşiği değiştiğinde tetiklenir)
    const canBreak = state.breakCredit >= AccrualEngine.MIN_BREAK_THRESHOLD;
    if (domCache.status !== state.status || domCache.canBreak !== canBreak) {
        if (state.status === STATUS.WORKING) {
            el.btnWork.style.display = 'none';
            el.btnBreak.style.display = 'block';
            el.btnStop.style.display = 'block';
            
            el.btnBreak.disabled = !canBreak;
            el.btnBreak.textContent = canBreak ? 'Mola Ver' : 'Kredi Bekleniyor...';
        } else if (state.status === STATUS.BREAK) {
            el.btnWork.style.display = 'block';
            el.btnBreak.style.display = 'none';
            el.btnStop.style.display = 'block';
            
            el.btnWork.textContent = 'Çalışmaya Dön';
        } else {
            // IDLE
            el.btnWork.style.display = 'block';
            el.btnBreak.style.display = 'none';
            el.btnStop.style.display = 'none';
            
            el.btnWork.textContent = 'Çalışmaya Başla';
        }
        domCache.status = state.status;
        domCache.canBreak = canBreak;
    }
});

// Event Listeners with Haptic Feedback
function handleBtnClick(btn, action) {
    HardwareManager.triggerVibration(btn);
    store.dispatch(action);
}

el.btnWork.addEventListener('click', () => handleBtnClick(el.btnWork, 'START_WORK'));
el.btnBreak.addEventListener('click', () => handleBtnClick(el.btnBreak, 'START_BREAK'));
el.btnStop.addEventListener('click', () => handleBtnClick(el.btnStop, 'STOP'));

el.modeInputs.forEach(input => {
    input.addEventListener('change', (e) => {
        HardwareManager.triggerVibration(e.target.parentElement);
        store.dispatch('SET_MODE', e.target.value);
    });
});

// Backup UI Handlers
el.btnExport.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnExport);
    StorageManager.exportData();
    el.lastBackupDate.textContent = StorageManager.getLastBackupDateStr();
});

el.btnImport.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnImport);
    el.inputImport.click();
});

el.inputImport.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
        const text = await file.text();
        await StorageManager.importData(text);
        el.lastBackupDate.textContent = StorageManager.getLastBackupDateStr();
        renderShowcase();
        alert('Yedek başarıyla geri yüklendi!');
    } catch (err) {
        alert('Geri yükleme hatası: ' + err.message);
    } finally {
        el.inputImport.value = '';
    }
});

el.btnCloseBackup.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnCloseBackup);
    el.backupReminder.style.display = 'none';
});

// Showcase UI Handlers
el.btnShowcase.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnShowcase);
    renderShowcase();
    el.badgeShowcase.style.display = 'flex';
});

el.btnCloseShowcase.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnCloseShowcase);
    el.badgeShowcase.style.display = 'none';
});

// FAZ 4: Service Worker Registration (PWA & Offline)
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js')
            .then(reg => console.log('Service Worker registered successfully.', reg))
            .catch(err => console.error('Service Worker registration failed.', err));
    });
}

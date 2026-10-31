const DB_NAME = 'botanical_flow_db';
const DB_VERSION = 1;
const STORE_NAME = 'sessions';

export const StorageManager = {
    db: null,

    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onerror = (e) => reject(e.target.error);

            request.onsuccess = (e) => {
                this.db = e.target.result;
                resolve();
            };

            request.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
                }
            };
        });
    },

    async saveSession(sessionData) {
        if (!this.db) await this.init();
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([STORE_NAME], 'readwrite');
            const store = transaction.objectStore(STORE_NAME);
            // Session datasını kaydet
            const request = store.add({ ...sessionData, timestamp: Date.now() });
            
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    },

    async getAllSessions() {
        if (!this.db) await this.init();
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([STORE_NAME], 'readonly');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.getAll();
            
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    },

    async exportData() {
        const sessions = await this.getAllSessions();
        const badges = JSON.parse(localStorage.getItem('bf_badges') || '[]');
        const stats = JSON.parse(localStorage.getItem('bf_stats') || '{"perfectCycles": 0, "earlyReturns": 0}');
        const backupData = {
            appName: 'Kiwidoro',
            version: 1,
            exportDate: new Date().toISOString(),
            sessions,
            badges,
            stats
        };

        const dataStr = JSON.stringify(backupData, null, 2);
        const blob = new Blob([dataStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const exportFileDefaultName = `kiwidoro_backup_${new Date().toISOString().split('T')[0]}.json`;

        const linkElement = document.createElement('a');
        linkElement.href = url;
        linkElement.download = exportFileDefaultName;
        document.body.appendChild(linkElement);
        linkElement.click();
        document.body.removeChild(linkElement);
        URL.revokeObjectURL(url);
        
        // ITP kalkanına karşı yedekleme tarihini sakla
        localStorage.setItem('bf_last_backup', Date.now());
    },

    async importData(jsonContent) {
        let data;
        try {
            data = typeof jsonContent === 'string' ? JSON.parse(jsonContent) : jsonContent;
        } catch (e) {
            throw new Error('Geçersiz JSON formatı.');
        }

        const sessions = Array.isArray(data) ? data : (data.sessions || []);
        
        if (!this.db) await this.init();

        const existingSessions = await this.getAllSessions();
        const existingTimestamps = new Set(existingSessions.map(s => s.timestamp));

        const tx = this.db.transaction([STORE_NAME], 'readwrite');
        const store = tx.objectStore(STORE_NAME);

        for (const s of sessions) {
            const { id, ...sessionWithoutId } = s;
            if (!existingTimestamps.has(s.timestamp)) {
                store.add(sessionWithoutId);
            }
        }

        if (data.badges && Array.isArray(data.badges)) {
            const currentBadges = JSON.parse(localStorage.getItem('bf_badges') || '[]');
            const mergedBadges = [...new Set([...currentBadges, ...data.badges])];
            localStorage.setItem('bf_badges', JSON.stringify(mergedBadges));
        }

        if (data.stats && typeof data.stats === 'object') {
            const currentStats = JSON.parse(localStorage.getItem('bf_stats') || '{"perfectCycles": 0, "earlyReturns": 0}');
            currentStats.perfectCycles = Math.max(currentStats.perfectCycles, data.stats.perfectCycles || 0);
            currentStats.earlyReturns = Math.max(currentStats.earlyReturns, data.stats.earlyReturns || 0);
            localStorage.setItem('bf_stats', JSON.stringify(currentStats));
        }

        return new Promise((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
    },
    
    getLastBackupDateStr() {
        const ts = localStorage.getItem('bf_last_backup');
        if (!ts) return 'Hiç yedeklenmedi';
        return new Date(parseInt(ts, 10)).toLocaleString('tr-TR');
    }
};

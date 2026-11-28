import { AccrualEngine, MODE, isMode, type Mode } from '../core/accrual.ts';
import {
  BADGES,
  BadgeEngine,
  toLocalDayNumber,
  type BadgeId,
  type SessionRecord
} from '../core/badges.ts';
import {
  FRUITS,
  FRUIT_IDS,
  FruitEngine,
  type FruitId
} from '../core/fruits.ts';
import {
  BASKET_RECIPES,
  MARKET_LIMITS,
  MARKET_PRICES,
  MarketEngine,
  THEMES,
  getItemSellValue,
  type MarketState,
  type ThemeId
} from '../core/market.ts';
import { STORAGE_KEYS, StorageManager } from '../core/storage.ts';
import {
  STATUS,
  store,
  type AppState,
  type CompletedCycle,
  type Status
} from '../core/store.ts';
import { HardwareManager } from '../hardware/hardware.ts';

type HubTab = 'basket' | 'market' | 'encyclopedia' | 'badges';

interface DomCache {
  mode: Mode | null;
  status: Status | null;
  timeText: string | null;
  creditText: string | null;
  isDebt: boolean | null;
  fillPercent: string | null;
  canBreak: boolean | null;
  ambientTimeText: string | null;
  ambientStatusText: string | null;
  marketLocked: boolean | null;
  atMaxCredit: boolean | null;
}

interface ToastEntry {
  icon?: string;
  image?: string;
  label: string;
  sublabel?: string;
}

const RARITY_LABELS: Record<string, string> = {
  common: 'Yaygın',
  uncommon: 'Nadir',
  epic: 'Destansı',
  legendary: 'Efsanevi'
};

interface BasketSlot {
  readonly x: number;
  readonly y: number;
  readonly rot: number;
  readonly z: number;
  readonly scale: number;
}

const BASKET_SLOTS: readonly BasketSlot[] = [
  { x: 50, y: 39, rot: -3, z: 2, scale: 0.96 },
  { x: 34, y: 42, rot: -10, z: 2, scale: 0.94 },
  { x: 66, y: 42, rot: 10, z: 2, scale: 0.94 },
  { x: 22, y: 47, rot: -14, z: 2, scale: 0.9 },
  { x: 78, y: 47, rot: 14, z: 2, scale: 0.9 },
  { x: 42, y: 50, rot: 5, z: 3, scale: 1.0 },
  { x: 58, y: 50, rot: -5, z: 3, scale: 1.0 },
  { x: 29, y: 53, rot: -9, z: 3, scale: 0.98 },
  { x: 71, y: 53, rot: 9, z: 3, scale: 0.98 },
  { x: 50, y: 54, rot: 2, z: 4, scale: 1.03 },
  { x: 38, y: 56, rot: -6, z: 4, scale: 1.0 },
  { x: 62, y: 56, rot: 6, z: 4, scale: 1.0 }
];

function getById<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing required DOM element: #${id}`);
  }
  return element as T;
}

function getAssetUrl(fileName: string): string {
  const base = import.meta.env.BASE_URL;
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${fileName}`;
}

/**
 * Formats seconds as [M]M:SS or [H]H:MM:SS without producing "-00:00".
 */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) {
    return '00:00';
  }
  const isNegative = seconds < 0;
  const absSec = Math.floor(Math.abs(seconds));

  const h = Math.floor(absSec / 3600);
  const m = Math.floor((absSec % 3600) / 60);
  const s = absSec % 60;

  const mm = m.toString().padStart(2, '0');
  const ss = s.toString().padStart(2, '0');
  const hh = h > 0 ? `${h.toString().padStart(2, '0')}:` : '';

  const formatted = `${hh}${mm}:${ss}`;
  return isNegative && absSec > 0 ? `-${formatted}` : formatted;
}

const AMBIENT_PIXEL_SHIFTS: readonly [number, number][] = [
  [0, 0],
  [-4, -3],
  [3, -4],
  [4, 2],
  [-3, 4],
  [-2, -4],
  [4, -1],
  [-4, 3]
];

const BURNOUT_THRESHOLD_SEC = 110 * 60;
const BREAK_CRITICAL_THRESHOLDS = [0, -120, -300, -900] as const;

/**
 * Formats seconds as AMOLED AOD-friendly minute text (no 1 Hz seconds jitter).
 */
export function formatAmbientMinutes(
  seconds: number,
  isCountdown = false
): string {
  if (!Number.isFinite(seconds)) {
    return '0 dk';
  }
  if (isCountdown && seconds > 0 && seconds < 60) {
    return '< 1 dk';
  }
  const isNegative = seconds < 0;
  const totalMinutes = Math.floor(Math.abs(seconds) / 60);
  if (totalMinutes === 0) {
    return '0 dk';
  }
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  const formatted = h > 0 ? `${h}s ${m.toString().padStart(2, '0')}dk` : `${m} dk`;
  return isNegative ? `-${formatted}` : formatted;
}

/**
 * Computes optimal next tick delay in milliseconds:
 * - IDLE: null (zero wakeups)
 * - Normal / Seconds mode: 1000 ms (1 Hz)
 * - Ambient Ultra-Battery (AOD) mode: aligns to minute boundaries (up to 60s) while still waking
 *   on exact break/debt/burnout thresholds so alerts never fire late.
 */
export function computeNextTickDelayMs(
  state: Readonly<AppState>,
  ambientMode: boolean,
  ambientEcoMode: boolean
): number | null {
  if (state.status === STATUS.IDLE) {
    return null;
  }
  if (!ambientMode || !ambientEcoMode) {
    return 1000;
  }

  if (state.status === STATUS.WORKING) {
    const secIntoMin = state.workTime % 60;
    const toNextMinSec = 60 - secIntoMin;
    const toBurnoutSec =
      state.workTime < BURNOUT_THRESHOLD_SEC ? BURNOUT_THRESHOLD_SEC - state.workTime : Infinity;
    const waitSec = Math.min(toNextMinSec, toBurnoutSec);
    return Math.max(1000, Math.ceil(waitSec * 1000));
  }

  // STATUS.BREAK: wake on next displayed minute OR exact critical debt threshold (0, -2m, -5m, -15m)
  let toNextThresholdSec = Infinity;
  for (const threshold of BREAK_CRITICAL_THRESHOLDS) {
    const diff = state.breakCredit - threshold;
    if (diff > 0 && diff < toNextThresholdSec) {
      toNextThresholdSec = diff;
    }
  }

  let toNextMinSec: number;
  if (state.breakCredit > 60) {
    const rem = state.breakCredit % 60;
    toNextMinSec = rem > 0 ? rem : 60;
  } else if (state.breakCredit > 0) {
    toNextMinSec = state.breakCredit;
  } else {
    toNextMinSec = 60 - (Math.abs(state.breakCredit) % 60);
  }

  const waitSec = Math.min(toNextMinSec, toNextThresholdSec);
  return Math.max(1000, Math.ceil(waitSec * 1000));
}

function readBoolPref(key: string, defaultValue: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === '1') return true;
    if (raw === '0') return false;
  } catch {
    // Ignore storage errors
  }
  return defaultValue;
}

function writeBoolPref(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function initApp(): void {
  const el = {
    btnWork: getById<HTMLButtonElement>('btn-work'),
    btnBreak: getById<HTMLButtonElement>('btn-break'),
    btnStop: getById<HTMLButtonElement>('btn-stop'),
    modeInputs: document.querySelectorAll<HTMLInputElement>('input[name="mode"]'),
    timeDisplay: getById<HTMLElement>('time-display'),
    creditDisplay: getById<HTMLElement>('credit-display'),
    seedContainer: getById<HTMLElement>('seed-container'),

    backupReminder: getById<HTMLElement>('backup-reminder'),
    lastBackupDate: getById<HTMLElement>('last-backup-date'),
    btnExport: getById<HTMLButtonElement>('btn-export'),
    btnImport: getById<HTMLButtonElement>('btn-import'),
    inputImport: getById<HTMLInputElement>('input-import'),
    btnCloseBackup: getById<HTMLButtonElement>('btn-close-backup'),

    topActions: getById<HTMLElement>('top-actions'),
    btnWakeLock: getById<HTMLButtonElement>('btn-wakelock'),
    btnAmbient: getById<HTMLButtonElement>('btn-ambient'),
    btnShowcase: getById<HTMLButtonElement>('btn-showcase'),
    btnMarket: getById<HTMLButtonElement>('btn-market'),
    modalBackdrop: getById<HTMLElement>('modal-backdrop'),
    badgeShowcase: getById<HTMLElement>('badge-showcase'),
    btnCloseShowcase: getById<HTMLButtonElement>('btn-close-showcase'),

    walletCoins: getById<HTMLElement>('wallet-coins'),
    walletShields: getById<HTMLElement>('wallet-shields'),
    walletFertilizer: getById<HTMLElement>('wallet-fertilizer'),
    marketLockBanner: getById<HTMLElement>('market-lock-banner'),

    tabButtons: document.querySelectorAll<HTMLButtonElement>('.hub-tab'),
    tabMarket: getById<HTMLButtonElement>('tab-market'),
    panels: {
      basket: getById<HTMLElement>('panel-basket'),
      market: getById<HTMLElement>('panel-market'),
      encyclopedia: getById<HTMLElement>('panel-encyclopedia'),
      badges: getById<HTMLElement>('panel-badges')
    },

    basketCapacityLabel: getById<HTMLElement>('basket-capacity-label'),
    basketCapFill: getById<HTMLElement>('basket-cap-fill'),
    basketFruitsLayer: getById<HTMLElement>('basket-fruits-layer'),
    basketEmptyOverlay: getById<HTMLElement>('basket-empty-overlay'),
    basketSelectedBar: getById<HTMLElement>('basket-selected-bar'),
    miniBasketDock: getById<HTMLButtonElement>('mini-basket-dock'),
    miniBasketFruits: getById<HTMLElement>('mini-basket-fruits'),
    miniBasketBadge: getById<HTMLElement>('mini-basket-badge'),
    recipeList: getById<HTMLElement>('recipe-list'),
    marketStatusPill: getById<HTMLElement>('market-status-pill'),
    marketStatusHint: getById<HTMLElement>('market-status-hint'),
    marketFeatured: getById<HTMLElement>('market-featured'),
    marketGrid: getById<HTMLElement>('market-grid'),
    themeGrid: getById<HTMLElement>('theme-grid'),
    encyclopediaCount: getById<HTMLElement>('encyclopedia-count'),
    encyclopediaGrid: getById<HTMLElement>('encyclopedia-grid'),
    badgeList: getById<HTMLElement>('badge-list'),
    heatmapGrid: getById<HTMLElement>('heatmap-grid'),

    badgeNotification: getById<HTMLElement>('badge-notification'),
    notificationTitle: getById<HTMLElement>('notification-title'),
    newBadgesContainer: getById<HTMLElement>('new-badges-container'),

    ambientHud: getById<HTMLElement>('ambient-hud'),
    ambientContent: getById<HTMLElement>('ambient-content'),
    ambientTime: getById<HTMLElement>('ambient-time'),
    ambientStatus: getById<HTMLElement>('ambient-status'),
    btnAmbientEco: getById<HTMLButtonElement>('btn-ambient-eco'),
    btnAmbientWakeLock: getById<HTMLButtonElement>('btn-ambient-wakelock'),
    mainCard: document.querySelector<HTMLElement>('.glass-card'),

    uiModeIcon: getById<HTMLImageElement>('ui-mode-icon'),
    ambientModeIcon: getById<HTMLImageElement>('ambient-mode-icon')
  };

  if (!el.mainCard) {
    throw new Error('Missing required DOM element: .glass-card');
  }
  const mainCard = el.mainCard;

  HardwareManager.init();

  let ambientMode = false;
  let ambientEcoMode = readBoolPref(STORAGE_KEYS.AMBIENT_ECO_MODE, true);
  let wakeLockEnabled = readBoolPref(STORAGE_KEYS.WAKE_LOCK_ENABLED, false);
  let pixelShiftIdx = 0;
  let activeTab: HubTab = 'basket';
  let selectedBasketUid: string | null = null;
  let marketState: MarketState = StorageManager.getMarketState();
  let notificationTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setTimeout> | null = null;
  let cycleQueue: Promise<void> = Promise.resolve();

  const dirtyTabs: Record<HubTab, boolean> = {
    basket: true,
    market: true,
    encyclopedia: true,
    badges: true
  };
  let heatmapDirty = true;

  function markHubDirty(tabs: HubTab[], includeHeatmap = false): void {
    for (const t of tabs) {
      dirtyTabs[t] = true;
    }
    if (includeHeatmap) {
      heatmapDirty = true;
    }
  }

  function isHubOpen(): boolean {
    return el.badgeShowcase.style.display !== 'none';
  }

  function openHub(tab: HubTab): void {
    if (tab === 'market' && !MarketEngine.canAccessMarket(store.getState().status)) {
      return;
    }
    switchTab(tab);
    el.modalBackdrop.style.display = 'block';
    el.badgeShowcase.style.display = 'flex';
    document.body.classList.add('modal-open');
    void renderHubActiveTab();
  }

  function closeHub(): void {
    el.badgeShowcase.style.display = 'none';
    el.modalBackdrop.style.display = 'none';
    document.body.classList.remove('modal-open');
  }

  function syncWakeLock(status: Status): void {
    // Only keep screen awake if the user explicitly enabled Wake Lock AND a session is active.
    // Never hold Wake Lock in IDLE so forgetting the phone open never drains the battery.
    HardwareManager.setAwakeMode(wakeLockEnabled && status !== STATUS.IDLE);
  }

  function updateBatteryControls(): void {
    el.btnWakeLock.textContent = wakeLockEnabled ? '☀️' : '🔋';
    el.btnWakeLock.title = wakeLockEnabled
      ? 'Ekranı Açık Tut (Wake Lock): Açık — Kapatmak için dokun'
      : 'Ekranı Açık Tut (Wake Lock): Kapalı — Pil Tasarrufu (Ekran kapansa da sayaç sürer)';

    el.btnAmbientEco.textContent = ambientEcoMode
      ? '⚡ Ultra Pil: Dakika'
      : '⏱️ Gösterim: Saniye';
    el.btnAmbientEco.classList.toggle('active', ambientEcoMode);

    el.btnAmbientWakeLock.textContent = wakeLockEnabled
      ? '☀️ Ekran: Açık Kalır'
      : '🔋 Ekran Uykusu: Serbest';
    el.btnAmbientWakeLock.classList.toggle('active', !wakeLockEnabled);
  }

  function scheduleTickLoop(state: Readonly<AppState>): void {
    if (tickTimer !== null) {
      clearTimeout(tickTimer);
      tickTimer = null;
    }
    const delayMs = computeNextTickDelayMs(state, ambientMode, ambientEcoMode);
    if (delayMs === null) {
      return;
    }
    tickTimer = setTimeout(() => {
      tickTimer = null;
      store.dispatch('TICK');
    }, delayMs);
  }

  let domCache: DomCache = {
    mode: null,
    status: null,
    timeText: null,
    creditText: null,
    isDebt: null,
    fillPercent: null,
    canBreak: null,
    ambientTimeText: null,
    ambientStatusText: null,
    marketLocked: null,
    atMaxCredit: null
  };

  function resetRenderCache(): void {
    domCache = {
      mode: null,
      status: null,
      timeText: null,
      creditText: null,
      isDebt: null,
      fillPercent: null,
      canBreak: null,
      ambientTimeText: null,
      ambientStatusText: null,
      marketLocked: null,
      atMaxCredit: null
    };
  }

  function triggerOneShotAnimation(element: HTMLElement, className: string): void {
    element.classList.remove('chibi-pop', 'chibi-boop', 'coin-pop');
    void element.offsetWidth;
    element.classList.add(className);
    element.addEventListener(
      'animationend',
      () => {
        element.classList.remove(className);
      },
      { once: true }
    );
  }

  function applyTheme(theme: ThemeId): void {
    if (theme === 'default') {
      document.body.removeAttribute('data-theme');
    } else {
      document.body.setAttribute('data-theme', theme);
    }
  }

  function renderMiniBasket(): void {
    const count = marketState.basket.length;
    const cap = marketState.basketCapacity;
    el.miniBasketBadge.textContent =
      count >= cap ? `Sepet: ${count}/${cap} • Dolu!` : `Sepet: ${count}/${cap}`;

    el.miniBasketFruits.replaceChildren();
    marketState.basket.forEach((item, idx) => {
      const slot = BASKET_SLOTS[idx % BASKET_SLOTS.length]!;
      const def = FRUITS[item.fruitId];
      const img = document.createElement('img');
      img.className = item.golden ? 'mini-fruit-img golden' : 'mini-fruit-img';
      img.src = getAssetUrl(def.image);
      img.alt = def.name;
      img.loading = 'lazy';
      img.style.setProperty('--slot-x', `${slot.x}%`);
      img.style.setProperty('--slot-y', `${slot.y}%`);
      img.style.setProperty('--slot-z', String(slot.z));
      img.style.setProperty('--fruit-rot', `${slot.rot}deg`);
      img.style.setProperty('--fruit-scale', String(slot.scale));
      img.style.setProperty('--stagger-idx', String(idx));
      el.miniBasketFruits.appendChild(img);
    });
  }

  function persistMarketState(next: MarketState): void {
    const coinsChanged = next.coins !== marketState.coins;
    marketState = next;
    StorageManager.saveMarketState(marketState);
    applyTheme(marketState.activeTheme);
    updateWalletBar();
    renderMiniBasket();
    markHubDirty(['basket', 'market', 'encyclopedia']);
    if (coinsChanged) {
      triggerOneShotAnimation(el.walletCoins, 'coin-pop');
    }
    if (isHubOpen()) {
      void renderHubActiveTab();
    }
  }

  function updateWalletBar(): void {
    el.btnShowcase.textContent = `🧺 Sepet (${marketState.basket.length}/${marketState.basketCapacity})`;
    const working = store.getState().status === STATUS.WORKING;
    el.btnMarket.textContent = working
      ? `🔒 Pazar • ${marketState.coins} 🪙`
      : `🏪 Pazar • ${marketState.coins} 🪙`;
    el.btnMarket.disabled = working;
    el.btnMarket.title = working
      ? 'Odaklanırken Pazar kapalıdır'
      : 'Pazar yerini aç';

    el.walletCoins.textContent = `${marketState.coins} 🪙`;
    el.walletShields.textContent = `🧊 ${marketState.fridgeShields}/${MARKET_LIMITS.MAX_SHIELD_STACK}`;
    el.walletFertilizer.textContent = `🌱 ${marketState.goldenFertilizers}/${MARKET_LIMITS.MAX_FERTILIZER_STACK}`;
  }

  function showToast(title: string, entries: ToastEntry[], isLoss = false): void {
    if (entries.length === 0) return;

    el.notificationTitle.textContent = title;
    el.badgeNotification.classList.toggle('loss', isLoss);
    el.newBadgesContainer.replaceChildren();

    for (const entry of entries) {
      const wrapper = document.createElement('div');
      wrapper.style.textAlign = 'center';
      wrapper.style.maxWidth = '150px';

      if (entry.image) {
        const img = document.createElement('img');
        img.src = getAssetUrl(entry.image);
        img.alt = entry.label;
        img.className = isLoss ? 'toast-fruit-img loss' : 'toast-fruit-img';
        wrapper.appendChild(img);
      } else if (entry.icon) {
        const iconEl = document.createElement('div');
        iconEl.style.fontSize = '1.9rem';
        iconEl.textContent = entry.icon;
        wrapper.appendChild(iconEl);
      }

      const nameEl = document.createElement('div');
      nameEl.style.fontSize = '0.82rem';
      nameEl.style.fontWeight = '600';
      nameEl.style.color = '#fff';
      nameEl.textContent = entry.label;
      wrapper.appendChild(nameEl);

      if (entry.sublabel) {
        const subEl = document.createElement('div');
        subEl.style.fontSize = '0.72rem';
        subEl.style.color = 'rgba(255,255,255,0.65)';
        subEl.textContent = entry.sublabel;
        wrapper.appendChild(subEl);
      }

      el.newBadgesContainer.appendChild(wrapper);
    }

    el.badgeNotification.style.display = 'flex';
    HardwareManager.triggerVibration();

    if (notificationTimer !== null) {
      clearTimeout(notificationTimer);
    }
    notificationTimer = setTimeout(() => {
      el.badgeNotification.style.display = 'none';
      notificationTimer = null;
    }, 5500);
  }

  function switchTab(nextTab: HubTab): void {
    const status = store.getState().status;
    // STRICT GUARD: Never allow switching into Market while WORKING
    if (nextTab === 'market' && !MarketEngine.canAccessMarket(status)) {
      return;
    }

    activeTab = nextTab;
    el.tabButtons.forEach((btn) => {
      const tab = btn.dataset.tab as HubTab | undefined;
      btn.classList.toggle('active', tab === activeTab);
    });

    (Object.keys(el.panels) as HubTab[]).forEach((key) => {
      el.panels[key].classList.toggle('active', key === activeTab);
    });
  }

  function renderSelectedFruitBar(status: Status): void {
    const marketOpen = MarketEngine.canAccessMarket(status);
    const selectedItem =
      selectedBasketUid !== null
        ? marketState.basket.find((b) => b.uid === selectedBasketUid) ?? null
        : null;

    if (!selectedItem) {
      if (marketState.basket.length === 0) {
        el.basketSelectedBar.style.display = 'none';
        el.basketSelectedBar.replaceChildren();
        return;
      }
      el.basketSelectedBar.style.display = 'flex';
      el.basketSelectedBar.className = 'basket-selected-bar';
      el.basketSelectedBar.replaceChildren();
      const hint = document.createElement('div');
      hint.className = 'basket-hint-caption';
      hint.style.marginTop = '0';
      hint.textContent = marketOpen
        ? 'İncelemek veya satmak için sepetteki bir meyveye dokun 👆'
        : '🔒 Odaklanırken satış kapalıdır • İncelemek için bir meyveye dokun';
      el.basketSelectedBar.appendChild(hint);
      return;
    }

    const def = FRUITS[selectedItem.fruitId];
    const freshness = FruitEngine.getFreshnessStatus(selectedItem, marketState.decay, Date.now());
    const value = getItemSellValue(selectedItem);

    el.basketSelectedBar.style.display = 'flex';
    el.basketSelectedBar.className = selectedItem.golden
      ? 'basket-selected-bar golden'
      : 'basket-selected-bar';
    el.basketSelectedBar.replaceChildren();

    const info = document.createElement('div');
    info.className = 'basket-selected-info';

    const thumb = document.createElement('img');
    thumb.className = 'basket-selected-thumb';
    thumb.src = getAssetUrl(def.image);
    thumb.alt = def.name;

    const textCol = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'fruit-title';
    title.textContent = selectedItem.golden ? `✨ ${def.name}` : def.name;

    const meta = document.createElement('div');
    meta.className = 'fruit-meta';
    const freshLabel =
      marketState.fridgeShields > 0
        ? '🧊 Kalkanla Korunuyor'
        : freshness === 'sensitive'
          ? '⚠️ Hassas (Yakında sat)'
          : '🌿 Taze';
    meta.textContent = `${RARITY_LABELS[def.rarity] ?? def.rarity} • ${freshLabel} • ${value} 🪙`;

    textCol.append(title, meta);
    info.append(thumb, textCol);

    const sellBtn = document.createElement('button');
    sellBtn.className = 'btn btn-sm btn-primary';
    sellBtn.textContent = marketOpen ? `Sat (+${value} 🪙)` : '🔒 Satış Kapalı';
    sellBtn.disabled = !marketOpen;
    sellBtn.addEventListener('click', () => {
      HardwareManager.triggerVibration(sellBtn);
      const res = MarketEngine.sellItem(marketState, selectedItem.uid, store.getState().status);
      if (res.ok) {
        selectedBasketUid = null;
        persistMarketState(res.state);
        showToast('🪙 Meyve Satıldı!', [
          { image: def.image, label: def.name, sublabel: `+${res.coinsDelta ?? 0} 🪙` }
        ]);
      }
    });

    el.basketSelectedBar.append(info, sellBtn);
  }

  function renderBasketTab(status: Status): void {
    const marketOpen = MarketEngine.canAccessMarket(status);
    el.basketCapacityLabel.textContent = `${marketState.basket.length} / ${marketState.basketCapacity}`;
    const capRatio = Math.min(100, (marketState.basket.length / marketState.basketCapacity) * 100);
    el.basketCapFill.style.width = `${capRatio.toFixed(0)}%`;

    // Clear stale selection if the fruit was sold/lost
    if (
      selectedBasketUid !== null &&
      !marketState.basket.some((b) => b.uid === selectedBasketUid)
    ) {
      selectedBasketUid = null;
    }

    el.basketFruitsLayer.replaceChildren();
    el.basketEmptyOverlay.style.display = marketState.basket.length === 0 ? 'block' : 'none';

    const now = Date.now();
    marketState.basket.forEach((item, idx) => {
      const slot = BASKET_SLOTS[idx % BASKET_SLOTS.length]!;
      const def = FRUITS[item.fruitId];
      const freshness = FruitEngine.getFreshnessStatus(item, marketState.decay, now);
      const isSelected = selectedBasketUid === item.uid;

      const node = document.createElement('button');
      node.type = 'button';
      node.className = `basket-fruit-node${item.golden ? ' golden' : ''}${
        freshness === 'sensitive' ? ' sensitive' : ''
      }${isSelected ? ' selected' : ''}`;
      node.dataset.uid = item.uid;
      node.title = `${def.name} (${getItemSellValue(item)} 🪙)`;
      node.setAttribute('aria-label', `${def.name} seç`);
      node.style.setProperty('--slot-x', `${slot.x}%`);
      node.style.setProperty('--slot-y', `${slot.y}%`);
      node.style.setProperty('--slot-z', String(slot.z));
      node.style.setProperty('--fruit-rot', `${slot.rot}deg`);
      node.style.setProperty('--fruit-scale', String(slot.scale));
      node.style.setProperty('--stagger-idx', String(idx));

      const img = document.createElement('img');
      img.src = getAssetUrl(def.image);
      img.alt = def.name;
      img.loading = 'lazy';
      node.appendChild(img);

      node.addEventListener('click', () => {
        HardwareManager.triggerVibration();
        selectedBasketUid = selectedBasketUid === item.uid ? null : item.uid;
        el.basketFruitsLayer.querySelectorAll<HTMLButtonElement>('.basket-fruit-node').forEach((n) => {
          n.classList.toggle('selected', n.dataset.uid === selectedBasketUid);
        });
        renderSelectedFruitBar(store.getState().status);
      });

      el.basketFruitsLayer.appendChild(node);
    });

    renderSelectedFruitBar(status);

    // Combo Recipes with Mini Studio Chibi Ingredient Previews
    el.recipeList.replaceChildren();
    const ownedCounts = new Map<FruitId, number>();
    for (const item of marketState.basket) {
      ownedCounts.set(item.fruitId, (ownedCounts.get(item.fruitId) ?? 0) + 1);
    }

    for (const recipe of BASKET_RECIPES) {
      const preview = MarketEngine.getRecipePreview(marketState, recipe);
      const card = document.createElement('div');
      card.className = preview.canCraft ? 'recipe-card ready' : 'recipe-card';

      const info = document.createElement('div');
      info.className = 'recipe-info';

      const title = document.createElement('div');
      title.className = 'fruit-title';
      title.textContent = `${recipe.icon} ${recipe.name} (×${recipe.multiplier})`;

      const desc = document.createElement('div');
      desc.className = 'fruit-meta';
      desc.textContent = preview.canCraft
        ? 'Tüm malzemeler sepette — kombo satışa hazır!'
        : `Eksik: ${preview.missing.map((id) => FRUITS[id].name.replace('Chibi ', '')).join(', ')}`;

      const row = document.createElement('div');
      row.className = 'recipe-ingredients-row';
      const usedInRow = new Map<FruitId, number>();
      for (const ingId of recipe.ingredients) {
        const def = FRUITS[ingId];
        const used = usedInRow.get(ingId) ?? 0;
        const hasIt = (ownedCounts.get(ingId) ?? 0) > used;
        if (hasIt) {
          usedInRow.set(ingId, used + 1);
        }
        const mini = document.createElement('img');
        mini.className = hasIt ? 'recipe-mini-fruit owned' : 'recipe-mini-fruit missing';
        mini.src = getAssetUrl(def.image);
        mini.alt = def.name;
        mini.title = hasIt ? `${def.name} (Sepette var)` : `${def.name} (Eksik)`;
        mini.loading = 'lazy';
        row.appendChild(mini);
      }

      info.append(title, desc, row);

      const craftBtn = document.createElement('button');
      craftBtn.className = 'btn btn-sm btn-primary';
      craftBtn.textContent = marketOpen ? `Sat (+${preview.payout} 🪙)` : '🔒 Kapalı';
      craftBtn.disabled = !marketOpen || !preview.canCraft;
      craftBtn.addEventListener('click', () => {
        HardwareManager.triggerVibration(craftBtn);
        const res = MarketEngine.sellRecipe(marketState, recipe.id, store.getState().status);
        if (res.ok) {
          persistMarketState(res.state);
          showToast(`${recipe.icon} Kombo Sepet Satıldı!`, [
            { icon: recipe.icon, label: recipe.name, sublabel: `+${res.coinsDelta ?? 0} 🪙` }
          ]);
        }
      });

      card.append(info, craftBtn);
      el.recipeList.appendChild(card);
    }
  }

  function createStockPips(filled: number, total: number): HTMLElement {
    const pips = document.createElement('div');
    pips.className = 'stock-pips';
    for (let i = 0; i < total; i++) {
      const pip = document.createElement('span');
      pip.className = i < filled ? 'stock-pip filled' : 'stock-pip';
      pips.appendChild(pip);
    }
    return pips;
  }

  function createSupplyCard(options: {
    icon: string;
    toneClass: string;
    title: string;
    desc: string;
    pipsFilled: number;
    pipsTotal: number;
    priceLabel: string;
    btnLabel: string;
    enabled: boolean;
    onClick: () => void;
  }): HTMLElement {
    const card = document.createElement('div');
    card.className = 'market-card';

    const head = document.createElement('div');
    head.className = 'market-card-head';

    const badge = document.createElement('div');
    badge.className = `market-icon-badge ${options.toneClass}`;
    badge.textContent = options.icon;

    const headText = document.createElement('div');
    headText.className = 'market-card-head-text';

    const title = document.createElement('div');
    title.className = 'fruit-title';
    title.textContent = options.title;

    headText.append(title, createStockPips(options.pipsFilled, options.pipsTotal));
    head.append(badge, headText);

    const desc = document.createElement('div');
    desc.className = 'fruit-meta';
    desc.textContent = options.desc;

    const footer = document.createElement('div');
    footer.className = 'market-card-footer';

    const price = document.createElement('span');
    price.className = 'market-price-tag';
    price.textContent = options.priceLabel;

    const btn = document.createElement('button');
    btn.className = 'btn btn-sm btn-primary';
    btn.textContent = options.btnLabel;
    btn.disabled = !options.enabled;
    btn.addEventListener('click', () => {
      HardwareManager.triggerVibration(btn);
      options.onClick();
    });

    footer.append(price, btn);
    card.append(head, desc, footer);
    return card;
  }

  function renderMarketTab(state: Readonly<AppState>): void {
    const isBreak = state.status === STATUS.BREAK;
    const marketOpen = MarketEngine.canAccessMarket(state.status);

    el.marketStatusPill.textContent = isBreak ? '🟢 Mola Tezgahı' : '🌙 Gece Tezgahı';
    el.marketStatusPill.classList.toggle('break-live', isBreak);
    el.marketStatusHint.textContent = isBreak
      ? 'Mola aktif — +5 dk mola kredisi satın alabilirsin!'
      : 'Alışveriş açık • Mola kredisi yalnızca molada açılır';

    // 1. Featured Hero Offer: Break Credit (+5 min) — ONLY during BREAK
    el.marketFeatured.replaceChildren();
    const atMaxCredit = state.breakCredit >= AccrualEngine.MAX_CREDIT;
    const canBuyCredit =
      isBreak && !atMaxCredit && marketState.coins >= MARKET_PRICES.BREAK_CREDIT_5M;
    const creditPct = Math.max(
      0,
      Math.min(100, (state.breakCredit / AccrualEngine.MAX_CREDIT) * 100)
    );

    const featuredCard = document.createElement('div');
    featuredCard.className =
      isBreak && !atMaxCredit ? 'market-featured-card break-ready' : 'market-featured-card';

    const left = document.createElement('div');
    left.className = 'market-featured-left';

    const clockBadge = document.createElement('div');
    clockBadge.className = 'market-icon-badge tone-break';
    clockBadge.textContent = '⏱️';

    const featText = document.createElement('div');
    featText.style.flex = '1';

    const featTitle = document.createElement('div');
    featTitle.className = 'fruit-title';
    featTitle.textContent = '+5 Dakika Mola Kredisi';

    const featDesc = document.createElement('div');
    featDesc.className = 'fruit-meta';
    featDesc.textContent = isBreak
      ? atMaxCredit
        ? 'Mola kredisi zaten 75 dk tavanında.'
        : 'Aktif molana anında +5 dk mola süresi ekler.'
      : 'Yalnızca mola zamanındayken satın alınabilir.';

    const meter = document.createElement('div');
    meter.className = 'market-credit-meter';

    const meterLabel = document.createElement('div');
    meterLabel.id = 'market-credit-live-text';
    meterLabel.className = 'fruit-meta';
    meterLabel.textContent = `Mevcut Kredi: ${formatTime(state.breakCredit)} / 75:00`;

    const meterBar = document.createElement('div');
    meterBar.className = 'market-credit-bar';
    const meterFill = document.createElement('div');
    meterFill.id = 'market-credit-live-fill';
    meterFill.className = 'market-credit-fill';
    meterFill.style.width = `${creditPct.toFixed(1)}%`;
    meterBar.appendChild(meterFill);
    meter.append(meterLabel, meterBar);

    featText.append(featTitle, featDesc, meter);
    left.append(clockBadge, featText);

    const buyCreditBtn = document.createElement('button');
    buyCreditBtn.className = 'btn btn-sm btn-primary';
    buyCreditBtn.textContent = isBreak
      ? atMaxCredit
        ? 'Tavanda'
        : `Satın Al • ${MARKET_PRICES.BREAK_CREDIT_5M} 🪙`
      : `🔒 Molada • ${MARKET_PRICES.BREAK_CREDIT_5M} 🪙`;
    buyCreditBtn.disabled = !canBuyCredit;
    buyCreditBtn.addEventListener('click', () => {
      HardwareManager.triggerVibration(buyCreditBtn);
      const now = Date.now();
      store.dispatch('TICK', undefined, now);
      const res = MarketEngine.buyBreakCredit(
        marketState,
        store.getState().status,
        (sec) => store.addPurchasedBreakCredit(sec, now)
      );
      if (res.ok) {
        persistMarketState(res.state);
        showToast('⏱️ Mola Kredisi Eklendi!', [
          { icon: '⏱️', label: '+5 Dakika', sublabel: `-${MARKET_PRICES.BREAK_CREDIT_5M} 🪙` }
        ]);
      }
    });

    featuredCard.append(left, buyCreditBtn);
    el.marketFeatured.appendChild(featuredCard);

    // 2. Boutique Supply & Upgrade Cards
    el.marketGrid.replaceChildren();

    const shieldsFull = marketState.fridgeShields >= MARKET_LIMITS.MAX_SHIELD_STACK;
    el.marketGrid.appendChild(
      createSupplyCard({
        icon: '🧊',
        toneClass: 'tone-ice',
        title: 'Soğutucu Kalkanı',
        desc: 'Sepetteki meyveleri 1 kayıp veya çürümeden korur.',
        pipsFilled: marketState.fridgeShields,
        pipsTotal: MARKET_LIMITS.MAX_SHIELD_STACK,
        priceLabel: shieldsFull ? 'Stok Dolu' : `${MARKET_PRICES.FRIDGE_SHIELD} 🪙`,
        btnLabel: shieldsFull ? 'Dolu' : 'Al',
        enabled: marketOpen && !shieldsFull && marketState.coins >= MARKET_PRICES.FRIDGE_SHIELD,
        onClick: () => {
          const res = MarketEngine.buyFridgeShield(marketState, store.getState().status);
          if (res.ok) {
            persistMarketState(res.state);
            showToast('🧊 Kalkan Alındı!', [
              { icon: '🧊', label: 'Soğutucu Kalkanı', sublabel: `${res.state.fridgeShields}/3 stok` }
            ]);
          }
        }
      })
    );

    const fertFull = marketState.goldenFertilizers >= MARKET_LIMITS.MAX_FERTILIZER_STACK;
    el.marketGrid.appendChild(
      createSupplyCard({
        icon: '🌱',
        toneClass: 'tone-gold',
        title: 'Altın Gübre',
        desc: 'Sonraki hasatta meyvelere +%30 Altın değer verir.',
        pipsFilled: marketState.goldenFertilizers,
        pipsTotal: MARKET_LIMITS.MAX_FERTILIZER_STACK,
        priceLabel: fertFull ? 'Stok Dolu' : `${MARKET_PRICES.GOLDEN_FERTILIZER} 🪙`,
        btnLabel: fertFull ? 'Dolu' : 'Al',
        enabled: marketOpen && !fertFull && marketState.coins >= MARKET_PRICES.GOLDEN_FERTILIZER,
        onClick: () => {
          const res = MarketEngine.buyGoldenFertilizer(marketState, store.getState().status);
          if (res.ok) {
            persistMarketState(res.state);
            showToast('🌱 Altın Gübre Hazır!', [
              { icon: '🌱', label: 'Altın Gübre', sublabel: 'Sonraki hasatta aktif' }
            ]);
          }
        }
      })
    );

    const nextUpgrade = MarketEngine.getNextBasketUpgrade(marketState);
    const upgradeTierCount = MARKET_PRICES.BASKET_UPGRADE_TIERS.length + 1;
    const currentTierLevel =
      1 +
      MARKET_PRICES.BASKET_UPGRADE_TIERS.filter((t) => marketState.basketCapacity >= t.capacity)
        .length;
    el.marketGrid.appendChild(
      createSupplyCard({
        icon: '🧺',
        toneClass: 'tone-basket',
        title: nextUpgrade
          ? `Sepet (${marketState.basketCapacity} → ${nextUpgrade.capacity})`
          : `Maks Sepet (${marketState.basketCapacity})`,
        desc: nextUpgrade
          ? "10'lu Büyük Hasat Sepeti için yeni meyve yuvaları açar."
          : 'Tüm sepet yuvaları en üst seviyede!',
        pipsFilled: currentTierLevel,
        pipsTotal: upgradeTierCount,
        priceLabel: nextUpgrade ? `${nextUpgrade.price} 🪙` : 'Maksimum',
        btnLabel: nextUpgrade ? 'Yükselt' : 'Tamam',
        enabled: marketOpen && nextUpgrade !== null && marketState.coins >= nextUpgrade.price,
        onClick: () => {
          const res = MarketEngine.buyBasketUpgrade(marketState, store.getState().status);
          if (res.ok) {
            persistMarketState(res.state);
            showToast('🧺 Sepet Genişletildi!', [
              { icon: '🧺', label: `${res.state.basketCapacity} Yuva`, sublabel: 'Daha büyük kombolar!' }
            ]);
          }
        }
      })
    );

    // 3. Visual OLED Swatch Theme Cards
    el.themeGrid.replaceChildren();
    for (const theme of Object.values(THEMES)) {
      const unlocked = marketState.unlockedThemes.includes(theme.id);
      const equipped = marketState.activeTheme === theme.id;
      const canAction =
        marketOpen && !equipped && (unlocked || marketState.coins >= theme.price);

      const card = document.createElement('div');
      card.className = equipped ? 'market-card highlight' : 'market-card';

      const head = document.createElement('div');
      head.className = 'market-card-head';

      const swatch = document.createElement('div');
      swatch.className = `theme-swatch swatch-${theme.id}`;

      const title = document.createElement('div');
      title.className = 'fruit-title';
      title.textContent = theme.name;

      head.append(swatch, title);

      const desc = document.createElement('div');
      desc.className = 'fruit-meta';
      desc.textContent = theme.description;

      const footer = document.createElement('div');
      footer.className = 'market-card-footer';

      const price = document.createElement('span');
      price.className = unlocked ? 'market-price-tag owned' : 'market-price-tag';
      price.textContent = equipped ? '✓ Aktif' : unlocked ? 'Açık' : `${theme.price} 🪙`;

      const btn = document.createElement('button');
      btn.className = 'btn btn-sm btn-primary';
      btn.textContent = equipped ? 'Kullanımda' : unlocked ? 'Seç' : 'Al';
      btn.disabled = !canAction;
      btn.addEventListener('click', () => {
        HardwareManager.triggerVibration(btn);
        const res = MarketEngine.buyOrEquipTheme(
          marketState,
          theme.id,
          store.getState().status
        );
        if (res.ok) {
          persistMarketState(res.state);
        }
      });

      footer.append(price, btn);
      card.append(head, desc, footer);
      el.themeGrid.appendChild(card);
    }
  }

  async function renderEncyclopediaAndBadges(): Promise<void> {
    // Encyclopedia (10 permanent discoveries)
    const discovered = new Set<FruitId>(marketState.encyclopedia);
    el.encyclopediaCount.textContent = `${discovered.size} / ${FRUIT_IDS.length}`;
    el.encyclopediaGrid.replaceChildren();

    FRUIT_IDS.forEach((id, idx) => {
      const def = FRUITS[id];
      const isDiscovered = discovered.has(id);
      const card = document.createElement('div');
      card.className = isDiscovered
        ? def.rarity === 'legendary'
          ? 'fruit-card legendary'
          : 'fruit-card'
        : 'fruit-card locked';
      card.style.setProperty('--stagger-idx', String(idx));

      const img = document.createElement('img');
      img.className = 'fruit-thumb';
      img.src = getAssetUrl(def.image);
      img.alt = def.name;
      img.loading = 'lazy';

      const rarity = document.createElement('span');
      rarity.className = `rarity-chip ${def.rarity}`;
      rarity.textContent = `${RARITY_LABELS[def.rarity] ?? def.rarity} • ${def.baseValue} 🪙`;

      const title = document.createElement('div');
      title.className = 'fruit-title';
      title.textContent = isDiscovered ? def.name : '??? (Keşfedilmedi)';

      const winRule = document.createElement('div');
      winRule.className = 'fruit-rule win';
      winRule.textContent = `+ ${def.winRule}`;

      const loseRule = document.createElement('div');
      loseRule.className = 'fruit-rule lose';
      loseRule.textContent = `- ${def.loseRule}`;

      card.append(img, rarity, title, winRule, loseRule);
      el.encyclopediaGrid.appendChild(card);
    });

    if (heatmapDirty) {
      await renderHeatmap();
      heatmapDirty = false;
    }
  }

  function renderBadgesTab(): void {
    const unlockedBadges = new Set(StorageManager.getUnlockedBadges());
    el.badgeList.replaceChildren();

    for (const badge of Object.values(BADGES)) {
      const item = document.createElement('div');
      item.className = unlockedBadges.has(badge.id) ? 'badge-item unlocked' : 'badge-item';

      const iconEl = document.createElement('div');
      iconEl.className = 'badge-icon';
      iconEl.textContent = badge.icon;

      const nameEl = document.createElement('div');
      nameEl.className = 'badge-name';
      nameEl.textContent = badge.name;

      const descEl = document.createElement('div');
      descEl.className = 'badge-desc';
      descEl.textContent = badge.description;

      item.append(iconEl, nameEl, descEl);
      el.badgeList.appendChild(item);
    }
  }

  async function renderHeatmap(): Promise<void> {
    el.heatmapGrid.replaceChildren();
    let allSessions: SessionRecord[] = [];
    try {
      allSessions = await StorageManager.getAllSessions();
    } catch (err) {
      console.warn('Heatmap sessions could not be loaded:', err);
    }

    const dayMap = new Map<number, number>();
    for (const s of allSessions) {
      const dayNum = toLocalDayNumber(s.timestamp);
      dayMap.set(dayNum, (dayMap.get(dayNum) ?? 0) + s.duration);
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    for (let i = 29; i >= 0; i--) {
      const day = new Date(today);
      day.setDate(today.getDate() - i);
      day.setHours(0, 0, 0, 0);
      const dayNum = toLocalDayNumber(day.getTime());
      const duration = dayMap.get(dayNum) ?? 0;

      const cell = document.createElement('div');
      cell.className = 'heatmap-cell';
      const minutes = Math.floor(duration / 60);
      cell.title = `${day.toLocaleDateString('tr-TR')}: ${minutes} dk`;

      let intensity = 0;
      if (duration > 0 && duration <= 3600) intensity = 1;
      else if (duration > 3600 && duration <= 2 * 3600) intensity = 2;
      else if (duration > 2 * 3600) intensity = 3;

      cell.setAttribute('data-intensity', String(intensity));
      el.heatmapGrid.appendChild(cell);
    }
  }

  async function renderHubActiveTab(): Promise<void> {
    const state = store.getState();
    const marketOpen = MarketEngine.canAccessMarket(state.status);
    el.tabMarket.disabled = !marketOpen;
    el.tabMarket.textContent = marketOpen ? '🏪 Pazar' : '🔒 Pazar';
    el.marketLockBanner.style.display = marketOpen ? 'none' : 'block';

    if (!marketOpen && activeTab === 'market') {
      switchTab('basket');
    }

    updateWalletBar();

    if (activeTab === 'basket' && dirtyTabs.basket) {
      renderBasketTab(state.status);
      dirtyTabs.basket = false;
    } else if (activeTab === 'market' && dirtyTabs.market) {
      renderMarketTab(state);
      dirtyTabs.market = false;
    } else if (activeTab === 'encyclopedia' && (dirtyTabs.encyclopedia || heatmapDirty)) {
      await renderEncyclopediaAndBadges();
      dirtyTabs.encyclopedia = false;
    } else if (activeTab === 'badges' && dirtyTabs.badges) {
      renderBadgesTab();
      dirtyTabs.badges = false;
    }
  }

  function runIdleDecayCheck(): void {
    const now = Date.now();
    const { losses, updatedDecay } = FruitEngine.evaluateIdleDecay(
      marketState.basket,
      marketState.decay,
      now
    );

    const decayChanged = JSON.stringify(updatedDecay) !== JSON.stringify(marketState.decay);
    if (losses.length === 0) {
      if (decayChanged) {
        persistMarketState({ ...marketState, decay: updatedDecay });
      }
      return;
    }

    const outcome = MarketEngine.applyLosses(
      { ...marketState, decay: updatedDecay },
      losses,
      now
    );
    persistMarketState(outcome.state);

    if (outcome.lost.length > 0) {
      showToast(
        '🥀 Tazelik Kaybı!',
        outcome.lost.map((l) => ({
          image: FRUITS[l.fruitId].image,
          label: `-${l.count} ${FRUITS[l.fruitId].name}`,
          sublabel: l.reason
        })),
        true
      );
    } else if (outcome.shielded.length > 0) {
      showToast(
        '🧊 Soğutucu Kalkanı Devreye Girdi!',
        outcome.shielded.map((s) => ({
          image: FRUITS[s.fruitId].image,
          label: `${FRUITS[s.fruitId].name} korundu`,
          sublabel: s.reason
        }))
      );
    }
  }

  function renderUI(state: Readonly<AppState>): void {
    // 1. Theme & Chibi Mode icons
    if (domCache.mode !== state.mode) {
      const wasInitialized = domCache.mode !== null;
      document.body.classList.remove(MODE.KIWI, MODE.STRAWBERRY);
      document.body.classList.add(state.mode);
      const modeImage = getAssetUrl(state.mode === MODE.KIWI ? 'kiwi.png' : 'strawberry.png');
      el.uiModeIcon.src = modeImage;
      el.ambientModeIcon.src = modeImage;
      if (wasInitialized) {
        triggerOneShotAnimation(el.uiModeIcon, 'chibi-pop');
      }

      el.modeInputs.forEach((input) => {
        input.checked = input.value === state.mode;
      });
      domCache.mode = state.mode;
    }

    document.body.classList.toggle('is-working', state.status === STATUS.WORKING);

    // Lock / unlock market triggers whenever WORKING status changes
    const marketLocked = !MarketEngine.canAccessMarket(state.status);
    if (domCache.marketLocked !== marketLocked) {
      domCache.marketLocked = marketLocked;
      updateWalletBar();
      el.tabMarket.disabled = marketLocked;
      el.tabMarket.textContent = marketLocked ? '🔒 Pazar' : '🏪 Pazar';
      el.marketLockBanner.style.display = marketLocked ? 'block' : 'none';
      markHubDirty(['basket', 'market']);
      if (marketLocked && isHubOpen()) {
        if (activeTab === 'market') {
          closeHub();
        } else {
          void renderHubActiveTab();
        }
      }
    }

    // 2. Ambient Mode branch (AMOLED Low-Luminance + AOD Minute Updates + Burn-in Pixel Shift)
    if (ambientMode) {
      const isWorking = state.status === STATUS.WORKING;
      const timeToDisplay = isWorking ? state.workTime : state.breakCredit;
      const ambientTimeStr = ambientEcoMode
        ? formatAmbientMinutes(timeToDisplay, state.status === STATUS.BREAK)
        : formatTime(timeToDisplay);
      const ambientDebt = !isWorking && state.breakCredit < 0;
      if (domCache.ambientTimeText !== ambientTimeStr) {
        el.ambientTime.textContent = ambientTimeStr;
        if (domCache.ambientTimeText !== null && ambientEcoMode) {
          pixelShiftIdx = (pixelShiftIdx + 1) % AMBIENT_PIXEL_SHIFTS.length;
          const [dx, dy] = AMBIENT_PIXEL_SHIFTS[pixelShiftIdx]!;
          el.ambientContent.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        }
        domCache.ambientTimeText = ambientTimeStr;
      }
      if (domCache.isDebt !== ambientDebt) {
        el.ambientTime.classList.toggle('debt', ambientDebt);
        domCache.isDebt = ambientDebt;
      }

      const modeText = state.mode === MODE.KIWI ? '🥝 Kivi' : '🍓 Çilek';
      const statusLabel =
        state.status === STATUS.WORKING
          ? 'ODAK'
          : state.status === STATUS.BREAK
            ? 'MOLA'
            : 'HAZIR';
      const ambientStatusStr = `${modeText} • ${statusLabel}`;
      if (domCache.ambientStatusText !== ambientStatusStr) {
        el.ambientStatus.textContent = ambientStatusStr;
        domCache.ambientStatusText = ambientStatusStr;
      }
      return;
    }

    // 3. Main displays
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

      // Live-update Pazar break credit readout in-place without tearing down buttons
      if (el.badgeShowcase.style.display !== 'none' && activeTab === 'market') {
        const liveText = document.getElementById('market-credit-live-text');
        const liveFill = document.getElementById('market-credit-live-fill');
        if (liveText) {
          liveText.textContent = `Mevcut Kredi: ${formatTime(state.breakCredit)} / 75:00`;
        }
        if (liveFill) {
          const pct = Math.max(0, Math.min(100, (state.breakCredit / AccrualEngine.MAX_CREDIT) * 100));
          liveFill.style.width = `${pct.toFixed(1)}%`;
        }
      }
    }

    const isDebt = state.breakCredit < 0;
    if (domCache.isDebt !== isDebt) {
      el.creditDisplay.classList.toggle('debt', isDebt);
      domCache.isDebt = isDebt;
    }

    // 4. Seed Capsule Fill Level
    const fillPercent = Math.max(
      0,
      Math.min(100, (state.breakCredit / AccrualEngine.MAX_CREDIT) * 100)
    ).toFixed(1);
    if (domCache.fillPercent !== fillPercent) {
      el.seedContainer.style.setProperty('--fill-percent', `${fillPercent}%`);
      domCache.fillPercent = fillPercent;
    }

    // 5. Button Visibility & State
    const canBreak = state.breakCredit >= AccrualEngine.MIN_BREAK_THRESHOLD;
    const atMaxCredit = state.breakCredit >= AccrualEngine.MAX_CREDIT;
    const statusOrBreakChanged = domCache.status !== state.status || domCache.canBreak !== canBreak;
    const maxCreditChanged = domCache.atMaxCredit !== atMaxCredit;

    if (statusOrBreakChanged) {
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
        el.btnWork.style.display = 'block';
        el.btnBreak.style.display = 'none';
        el.btnStop.style.display = 'none';

        el.btnWork.textContent = 'Çalışmaya Başla';
      }
      domCache.status = state.status;
      domCache.canBreak = canBreak;
    }

    if (statusOrBreakChanged || maxCreditChanged) {
      domCache.atMaxCredit = atMaxCredit;
      markHubDirty(['market']);
      if (isHubOpen() && activeTab === 'market') {
        void renderHubActiveTab();
      }
    }
  }

  function exitAmbientMode(shouldRender = true): void {
    if (!ambientMode) return;
    ambientMode = false;
    document.body.classList.remove('is-ambient');
    el.ambientHud.style.display = 'none';
    el.ambientContent.style.transform = '';
    mainCard.style.display = 'flex';
    mainCard.style.opacity = '1';
    mainCard.style.pointerEvents = 'auto';
    el.topActions.style.display = '';

    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        void document.exitFullscreen().catch(() => {});
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        void Promise.resolve(document.webkitExitFullscreen()).catch(() => {});
      }
    } catch {
      // Ignore fullscreen exit errors
    }

    // Catch up immediately on exit from 60s AOD mode and switch back to 1 Hz
    store.dispatch('TICK');
    const latest = store.getState();
    syncWakeLock(latest.status);
    scheduleTickLoop(latest);
    resetRenderCache();
    if (shouldRender) {
      renderUI(latest);
    }
  }

  function enterAmbientMode(): void {
    if (ambientMode) return;
    ambientMode = true;
    document.body.classList.add('is-ambient');
    HardwareManager.triggerVibration();
    closeHub();
    el.ambientHud.style.display = 'flex';
    mainCard.style.display = 'none';
    el.topActions.style.display = 'none';
    el.backupReminder.style.display = 'none';

    try {
      if (document.documentElement.requestFullscreen) {
        void document.documentElement.requestFullscreen().catch(() => {});
      } else if (document.documentElement.webkitRequestFullscreen) {
        void Promise.resolve(document.documentElement.webkitRequestFullscreen()).catch(() => {});
      }
    } catch {
      // Ignore fullscreen request errors
    }

    const latest = store.getState();
    syncWakeLock(latest.status);
    scheduleTickLoop(latest);
    resetRenderCache();
    renderUI(latest);
  }

  async function processCycleCompletion(cycle: CompletedCycle): Promise<void> {
    const isMeaningfulWork = cycle.duration >= 5;
    if (!isMeaningfulWork && !cycle.fromBreak) {
      return;
    }

    try {
      const stats = StorageManager.getStats();
      const sessionInput: Omit<SessionRecord, 'id'> = {
        mode: cycle.mode,
        duration: isMeaningfulWork ? cycle.duration : 0,
        earnedCredit: cycle.earnedCredit,
        timestamp: cycle.timestamp,
        returnedOnTime: cycle.returnedOnTime,
        reachedMaxCredit: cycle.reachedMaxCredit
      };

      let savedOrCandidate: SessionRecord = sessionInput;
      if (isMeaningfulWork) {
        savedOrCandidate = await StorageManager.saveSession(sessionInput);
      }

      const allSessions = await StorageManager.getAllSessions();

      // 1. Evaluate Original 12 Canonical Badges
      const evaluatedBadges = BadgeEngine.evaluateSession(savedOrCandidate, allSessions, stats);
      const previouslyUnlocked = StorageManager.getUnlockedBadges();
      const unlockedSet = new Set(previouslyUnlocked);
      const newBadges: BadgeId[] = [];
      for (const badgeId of evaluatedBadges) {
        if (!unlockedSet.has(badgeId)) {
          unlockedSet.add(badgeId);
          newBadges.push(badgeId);
        }
      }
      if (newBadges.length > 0) {
        StorageManager.saveUnlockedBadges([...unlockedSet]);
        markHubDirty(['badges']);
      }
      if (isMeaningfulWork) {
        markHubDirty(['encyclopedia'], true);
      }

      // 2. Update decay timestamps & consecutive break debt counter
      let nextMarket: MarketState = {
        ...marketState,
        decay: { ...marketState.decay }
      };

      if (cycle.duration >= 20 * 60) {
        nextMarket.decay.lastValidSessionAt = cycle.timestamp;
        nextMarket.decay.lastValidSessionDay = toLocalDayNumber(cycle.timestamp);
        const endHour = new Date(cycle.timestamp).getHours();
        if (endHour >= 6 && endHour < 18) {
          nextMarket.decay.lastDaytimeSessionAt = cycle.timestamp;
        }
      }

      if (cycle.fromBreak) {
        if (cycle.endedInDebt || cycle.hadDebtDuringBreak) {
          nextMarket.consecutiveDebtBreaks += 1;
        } else {
          nextMarket.consecutiveDebtBreaks = 0;
        }
      }

      // 3. Evaluate 10 Studio Chibi Fruit Wins & Cycle Losses
      const { earned, updatedClaims } = FruitEngine.evaluateWins(
        cycle,
        allSessions,
        stats,
        nextMarket.dailyClaims
      );
      nextMarket.dailyClaims = updatedClaims;

      const harvest = MarketEngine.applyHarvest(nextMarket, earned, cycle.timestamp);
      nextMarket = harvest.state;

      const cycleLossTriggers = FruitEngine.evaluateCycleLosses(
        cycle,
        nextMarket.consecutiveDebtBreaks
      );
      const lossOutcome = MarketEngine.applyLosses(nextMarket, cycleLossTriggers, cycle.timestamp);
      nextMarket = lossOutcome.state;

      persistMarketState(nextMarket);

      // 4. Present clear notifications (never silently swallow losses/shields when gains also exist)
      const combinedEntries: ToastEntry[] = [];
      for (const item of harvest.addedToBasket) {
        const def = FRUITS[item.fruitId];
        combinedEntries.push({
          image: def.image,
          label: item.golden ? `✨ ${def.name}` : def.name,
          sublabel: harvest.newlyDiscovered.includes(item.fruitId)
            ? 'Yeni keşif + Sepete eklendi!'
            : 'Sepete eklendi'
        });
      }
      for (const ov of harvest.overflowSold) {
        const def = FRUITS[ov.fruitId];
        combinedEntries.push({
          image: def.image,
          label: `${def.name} (Taşma)`,
          sublabel: `Sepet dolu • +${ov.coins} 🪙`
        });
      }
      for (const bId of newBadges) {
        combinedEntries.push({
          icon: BADGES[bId].icon,
          label: BADGES[bId].name,
          sublabel: 'Kanonik Rozet'
        });
      }
      for (const l of lossOutcome.lost) {
        combinedEntries.push({
          image: FRUITS[l.fruitId].image,
          label: `-${l.count} ${FRUITS[l.fruitId].name}`,
          sublabel: l.reason
        });
      }
      for (const s of lossOutcome.shielded) {
        combinedEntries.push({
          image: FRUITS[s.fruitId].image,
          label: `🧊 ${FRUITS[s.fruitId].name} korundu`,
          sublabel: s.reason
        });
      }

      if (combinedEntries.length > 0) {
        const onlyLoss =
          harvest.addedToBasket.length === 0 &&
          harvest.overflowSold.length === 0 &&
          newBadges.length === 0 &&
          lossOutcome.lost.length > 0;
        const onlyShield =
          harvest.addedToBasket.length === 0 &&
          harvest.overflowSold.length === 0 &&
          newBadges.length === 0 &&
          lossOutcome.lost.length === 0 &&
          lossOutcome.shielded.length > 0;

        const toastTitle = onlyLoss
          ? '🥀 Sepetten Meyve Kaybedildi!'
          : onlyShield
            ? '🧊 Soğutucu Kalkanı Korudu!'
            : '🧺 Hasat & Durum Özeti';
        showToast(toastTitle, combinedEntries, onlyLoss);
      }
    } catch (err) {
      console.error('Session processing error:', err);
    }
  }

  function handleStateEffects(state: Readonly<AppState>): void {
    syncWakeLock(state.status);

    if (state.breakEndedAlert || state.burnoutAlert) {
      void HardwareManager.playChime();
      HardwareManager.triggerVibration();
    }

    // Live threshold fruit losses (debt crossing 0, -2m, -5m, -15m; burnout 110m)
    const liveLossTriggers = FruitEngine.evaluateLiveAlertLosses({
      breakEndedAlert: state.breakEndedAlert,
      debtTiersReached: state.debtTiersReached,
      burnoutAlert: state.burnoutAlert
    });
    if (liveLossTriggers.length > 0) {
      const outcome = MarketEngine.applyLosses(marketState, liveLossTriggers);
      persistMarketState(outcome.state);
      if (outcome.lost.length > 0) {
        showToast(
          '🥀 Meyve Kaybı!',
          outcome.lost.map((l) => ({
            image: FRUITS[l.fruitId].image,
            label: `-${l.count} ${FRUITS[l.fruitId].name}`,
            sublabel: l.reason
          })),
          true
        );
      } else if (outcome.shielded.length > 0) {
        showToast(
          '🧊 Soğutucu Kalkanı Devrede!',
          outcome.shielded.map((s) => ({
            image: FRUITS[s.fruitId].image,
            label: `${FRUITS[s.fruitId].name} korundu`,
            sublabel: s.reason
          }))
        );
      }
    }

    const cycle = state.completedCycle;
    if (!cycle) return;

    if (cycle.fromBreak) {
      const stats = StorageManager.getStats();
      if (cycle.returnedEarly) {
        stats.earlyReturns += 1;
      }
      if (cycle.returnedOnTime) {
        stats.perfectCycles += 1;
      } else {
        stats.perfectCycles = 0;
      }
      StorageManager.saveStats(stats);
    }

    if (state.status === STATUS.IDLE) {
      if (ambientMode) {
        exitAmbientMode(false);
      }
      void HardwareManager.playChime();
      el.lastBackupDate.textContent = StorageManager.getLastBackupDateStr();
      el.backupReminder.style.display = 'flex';
    }

    cycleQueue = cycleQueue.then(() => processCycleCompletion(cycle));
  }

  // Initial theme, battery prefs, wallet, and live main-screen mini basket render
  applyTheme(marketState.activeTheme);
  updateBatteryControls();
  updateWalletBar();
  renderMiniBasket();

  // Subscribe to Store (adaptive tick loop: 0 Hz idle, 1 Hz active, 60s AOD in Ambient Eco)
  store.subscribe((state) => {
    scheduleTickLoop(state);
    handleStateEffects(state);
    renderUI(state);
  });

  // Immediate catch-up on foreground return + flush persistence before iOS Safari tab kill
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      store.dispatch('TICK');
      runIdleDecayCheck();
    } else {
      store.flushPersistence();
    }
  });

  window.addEventListener('pagehide', () => {
    store.flushPersistence();
  });

  // Double click for Ambient HUD toggle
  document.addEventListener('dblclick', (e) => {
    const target = e.target as HTMLElement | null;
    if (
      target?.closest('button') ||
      target?.closest('input') ||
      target?.closest('label') ||
      target?.closest('.showcase-modal') ||
      target?.closest('.backup-reminder')
    ) {
      return;
    }

    if (ambientMode) {
      exitAmbientMode();
    } else {
      enterAmbientMode();
    }
  });

  el.ambientHud.addEventListener('click', () => {
    exitAmbientMode();
  });

  el.btnAmbientEco.addEventListener('click', (e) => {
    e.stopPropagation();
    ambientEcoMode = !ambientEcoMode;
    writeBoolPref(STORAGE_KEYS.AMBIENT_ECO_MODE, ambientEcoMode);
    updateBatteryControls();
    store.dispatch('TICK');
    const latest = store.getState();
    scheduleTickLoop(latest);
    domCache.ambientTimeText = null;
    renderUI(latest);
  });

  function toggleWakeLock(): void {
    wakeLockEnabled = !wakeLockEnabled;
    writeBoolPref(STORAGE_KEYS.WAKE_LOCK_ENABLED, wakeLockEnabled);
    updateBatteryControls();
    syncWakeLock(store.getState().status);
  }

  el.btnAmbientWakeLock.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleWakeLock();
  });

  el.btnWakeLock.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnWakeLock);
    toggleWakeLock();
    showToast(
      wakeLockEnabled ? '☀️ Ekran Açık Tutma Açıldı' : '🔋 Pil Tasarrufu Aktif',
      [
        {
          icon: wakeLockEnabled ? '☀️' : '🔋',
          label: wakeLockEnabled ? 'Wake Lock Açık' : 'Ekran Uykusu Serbest',
          sublabel: wakeLockEnabled
            ? 'Aktif seansta ekran kapanmaz'
            : 'Ekran kapansa da sayaç tam doğrulukla çalışır'
        }
      ]
    );
  });

  const handleFullscreenChange = (): void => {
    const isFullscreen = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    if (!isFullscreen && ambientMode) {
      exitAmbientMode();
    }
  };
  document.addEventListener('fullscreenchange', handleFullscreenChange);
  document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

  // Cute mascot tap boop easter egg
  el.uiModeIcon.addEventListener('click', () => {
    triggerOneShotAnimation(el.uiModeIcon, 'chibi-boop');
    HardwareManager.triggerVibration();
  });

  // Control buttons
  el.btnWork.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnWork);
    closeHub();
    el.backupReminder.style.display = 'none';
    store.dispatch('START_WORK');
  });

  el.btnBreak.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnBreak);
    store.dispatch('START_BREAK');
  });

  el.btnStop.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnStop);
    store.dispatch('STOP');
  });

  el.modeInputs.forEach((input) => {
    input.addEventListener('change', (e) => {
      const target = e.currentTarget as HTMLInputElement;
      const pill = target.nextElementSibling as HTMLElement | null;
      HardwareManager.triggerVibration(pill);
      if (isMode(target.value)) {
        store.dispatch('SET_MODE', target.value);
      }
    });
  });

  // Hub modal & Ambient triggers
  el.btnAmbient.addEventListener('click', () => {
    enterAmbientMode();
  });

  el.miniBasketDock.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.miniBasketDock);
    openHub('basket');
  });

  el.btnShowcase.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnShowcase);
    openHub('basket');
  });

  el.btnMarket.addEventListener('click', () => {
    if (!MarketEngine.canAccessMarket(store.getState().status)) {
      return;
    }
    HardwareManager.triggerVibration(el.btnMarket);
    openHub('market');
  });

  el.tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab as HubTab | undefined;
      if (!tab || btn.disabled) return;
      HardwareManager.triggerVibration(btn);
      switchTab(tab);
      void renderHubActiveTab();
    });
  });

  el.btnCloseShowcase.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnCloseShowcase);
    closeHub();
  });

  el.modalBackdrop.addEventListener('click', () => {
    closeHub();
  });

  // Backup UI Handlers
  el.btnExport.addEventListener('click', async () => {
    HardwareManager.triggerVibration(el.btnExport);
    try {
      await StorageManager.exportData();
      el.lastBackupDate.textContent = StorageManager.getLastBackupDateStr();
      showToast('💾 Yedek İndirildi', [
        { icon: '📦', label: 'JSON Yedek', sublabel: 'Cihazına kaydedildi' }
      ]);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bilinmeyen hata';
      showToast('⚠️ Yedekleme Hatası', [{ icon: '⚠️', label: message }], true);
    }
  });

  el.btnImport.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnImport);
    el.inputImport.click();
  });

  el.inputImport.addEventListener('change', async (e) => {
    const target = e.currentTarget as HTMLInputElement;
    const file = target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await StorageManager.importData(text);

      // Reload market state & reconcile canonical badges
      marketState = StorageManager.getMarketState();
      selectedBasketUid = null;
      applyTheme(marketState.activeTheme);
      updateWalletBar();
      renderMiniBasket();

      const allSessions = await StorageManager.getAllSessions();
      const stats = StorageManager.getStats();
      const reconciled = BadgeEngine.evaluateHistory(allSessions, stats);
      const merged = [...new Set([...StorageManager.getUnlockedBadges(), ...reconciled])];
      StorageManager.saveUnlockedBadges(merged);

      markHubDirty(['basket', 'market', 'encyclopedia', 'badges'], true);
      el.lastBackupDate.textContent = StorageManager.getLastBackupDateStr();
      if (isHubOpen()) {
        await renderHubActiveTab();
      }
      showToast('✅ Yedek Yüklendi!', [
        { icon: '📦', label: 'Geri Yükleme Tamam', sublabel: 'Tüm verilerin güncellendi' }
      ]);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bilinmeyen hata';
      showToast('⚠️ Geri Yükleme Hatası', [{ icon: '⚠️', label: message }], true);
    } finally {
      el.inputImport.value = '';
    }
  });

  el.btnCloseBackup.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnCloseBackup);
    el.backupReminder.style.display = 'none';
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (isHubOpen()) {
      closeHub();
    }
    if (el.backupReminder.style.display !== 'none') {
      el.backupReminder.style.display = 'none';
    }
  });

  // Evaluate any offline freshness/inactivity decay on startup
  runIdleDecayCheck();
}

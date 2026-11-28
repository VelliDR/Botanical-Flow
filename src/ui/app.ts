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
import { StorageManager } from '../core/storage.ts';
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
    btnShowcase: getById<HTMLButtonElement>('btn-showcase'),
    btnMarket: getById<HTMLButtonElement>('btn-market'),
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
    basketGrid: getById<HTMLElement>('basket-grid'),
    recipeList: getById<HTMLElement>('recipe-list'),
    marketStatusHint: getById<HTMLElement>('market-status-hint'),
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
    ambientTime: getById<HTMLElement>('ambient-time'),
    ambientStatus: getById<HTMLElement>('ambient-status'),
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
  let activeTab: HubTab = 'basket';
  let marketState: MarketState = StorageManager.getMarketState();
  let notificationTimer: ReturnType<typeof setTimeout> | null = null;
  let cycleQueue: Promise<void> = Promise.resolve();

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

  function applyTheme(theme: ThemeId): void {
    if (theme === 'default') {
      document.body.removeAttribute('data-theme');
    } else {
      document.body.setAttribute('data-theme', theme);
    }
  }

  function persistMarketState(next: MarketState): void {
    marketState = next;
    StorageManager.saveMarketState(marketState);
    applyTheme(marketState.activeTheme);
    updateWalletBar();
    if (el.badgeShowcase.style.display !== 'none') {
      void renderHub();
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
        img.style.width = '44px';
        img.style.height = '44px';
        img.style.objectFit = 'contain';
        if (isLoss) {
          img.style.filter = 'grayscale(0.85) opacity(0.7)';
        }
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

  function renderBasketTab(status: Status): void {
    const marketOpen = MarketEngine.canAccessMarket(status);
    el.basketCapacityLabel.textContent = `${marketState.basket.length} / ${marketState.basketCapacity}`;
    el.basketGrid.replaceChildren();

    if (marketState.basket.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-hint';
      empty.textContent =
        'Sepetin şimdilik boş. 25+ dk odaklanarak ilk Chibi meyveni hasat edebilirsin!';
      el.basketGrid.appendChild(empty);
    } else {
      const now = Date.now();
      for (const item of marketState.basket) {
        const def = FRUITS[item.fruitId];
        const freshness = FruitEngine.getFreshnessStatus(item, marketState.decay, now);
        const value = getItemSellValue(item);

        const card = document.createElement('div');
        card.className = `fruit-card${item.golden ? ' golden' : ''}${
          freshness === 'sensitive' ? ' sensitive' : ''
        }`;

        const img = document.createElement('img');
        img.className = 'fruit-thumb';
        img.src = getAssetUrl(def.image);
        img.alt = def.name;
        img.loading = 'lazy';

        const title = document.createElement('div');
        title.className = 'fruit-title';
        title.textContent = item.golden ? `✨ ${def.name}` : def.name;

        const meta = document.createElement('div');
        meta.className = 'fruit-meta';
        const freshLabel =
          marketState.fridgeShields > 0
            ? '🧊 Korunuyor'
            : freshness === 'sensitive'
              ? '⚠️ Hassas'
              : '🌿 Taze';
        meta.textContent = `${freshLabel} • ${value} 🪙`;

        const sellBtn = document.createElement('button');
        sellBtn.className = 'btn btn-sm btn-primary';
        sellBtn.textContent = marketOpen ? `Sat (+${value} 🪙)` : '🔒 Satış Kapalı';
        sellBtn.disabled = !marketOpen;
        sellBtn.addEventListener('click', () => {
          HardwareManager.triggerVibration(sellBtn);
          const res = MarketEngine.sellItem(marketState, item.uid, store.getState().status);
          if (res.ok) {
            persistMarketState(res.state);
            showToast('🪙 Meyve Satıldı!', [
              { image: def.image, label: def.name, sublabel: `+${res.coinsDelta ?? 0} 🪙` }
            ]);
          }
        });

        card.append(img, title, meta, sellBtn);
        el.basketGrid.appendChild(card);
      }
    }

    // Combo Recipes
    el.recipeList.replaceChildren();
    for (const recipe of BASKET_RECIPES) {
      const preview = MarketEngine.getRecipePreview(marketState, recipe);
      const card = document.createElement('div');
      card.className = 'recipe-card';

      const info = document.createElement('div');
      info.className = 'recipe-info';

      const title = document.createElement('div');
      title.className = 'fruit-title';
      title.textContent = `${recipe.icon} ${recipe.name} (×${recipe.multiplier})`;

      const desc = document.createElement('div');
      desc.className = 'fruit-meta';
      desc.textContent = preview.canCraft
        ? `${recipe.description} — Hazır!`
        : `${recipe.description} • Eksik: ${preview.missing.map((id) => FRUITS[id].name.replace('Chibi ', '')).join(', ')}`;

      info.append(title, desc);

      const craftBtn = document.createElement('button');
      craftBtn.className = 'btn btn-sm btn-primary';
      craftBtn.textContent = marketOpen ? `Sepet Sat (+${preview.payout} 🪙)` : '🔒 Kapalı';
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

  function renderMarketTab(state: Readonly<AppState>): void {
    const isBreak = state.status === STATUS.BREAK;
    const marketOpen = MarketEngine.canAccessMarket(state.status);
    el.marketStatusHint.textContent = isBreak
      ? '🟢 Mola aktif — Mola kredisi alabilirsin!'
      : 'ℹ️ Mola kredisi yalnızca mola zamanında alınabilir';

    el.marketGrid.replaceChildren();

    // 1. Break Credit (+5 min) — ONLY during BREAK
    const atMaxCredit = state.breakCredit >= AccrualEngine.MAX_CREDIT;
    const canBuyCredit =
      isBreak && !atMaxCredit && marketState.coins >= MARKET_PRICES.BREAK_CREDIT_5M;
    const creditCard = createMarketCard(
      '⏱️ +5 dk Mola Kredisi',
      isBreak
        ? atMaxCredit
          ? 'Mola kredisi zaten 75 dk tavanında.'
          : 'Mevcut molana anında +5 dakika kredi ekler.'
        : 'Yalnızca moladayken satın alınabilir.',
      `${MARKET_PRICES.BREAK_CREDIT_5M} 🪙`,
      canBuyCredit,
      true,
      () => {
        // Flush pending tick first with identical timestamp so any debt/alert side effects
        // update marketState BEFORE buyBreakCredit reads it (prevents stale state overwrite).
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
      }
    );
    el.marketGrid.appendChild(creditCard);

    // 2. Fridge Shield
    const canBuyShield =
      marketOpen &&
      marketState.fridgeShields < MARKET_LIMITS.MAX_SHIELD_STACK &&
      marketState.coins >= MARKET_PRICES.FRIDGE_SHIELD;
    el.marketGrid.appendChild(
      createMarketCard(
        `🧊 Soğutucu Kalkanı (${marketState.fridgeShields}/${MARKET_LIMITS.MAX_SHIELD_STACK})`,
        'Sepetteki meyveleri 1 kez kayıp veya çürümeden korur.',
        marketState.fridgeShields >= MARKET_LIMITS.MAX_SHIELD_STACK
          ? 'Dolu'
          : `${MARKET_PRICES.FRIDGE_SHIELD} 🪙`,
        canBuyShield,
        false,
        () => {
          const res = MarketEngine.buyFridgeShield(marketState, store.getState().status);
          if (res.ok) {
            persistMarketState(res.state);
            showToast('🧊 Kalkan Alındı!', [
              { icon: '🧊', label: 'Soğutucu Kalkanı', sublabel: `${res.state.fridgeShields}/3 stok` }
            ]);
          }
        }
      )
    );

    // 3. Golden Fertilizer
    const canBuyFert =
      marketOpen &&
      marketState.goldenFertilizers < MARKET_LIMITS.MAX_FERTILIZER_STACK &&
      marketState.coins >= MARKET_PRICES.GOLDEN_FERTILIZER;
    el.marketGrid.appendChild(
      createMarketCard(
        `🌱 Altın Gübre (${marketState.goldenFertilizers}/${MARKET_LIMITS.MAX_FERTILIZER_STACK})`,
        'Bir sonraki hasatta kazanılan meyvelere +%30 Altın değer verir.',
        marketState.goldenFertilizers >= MARKET_LIMITS.MAX_FERTILIZER_STACK
          ? 'Dolu'
          : `${MARKET_PRICES.GOLDEN_FERTILIZER} 🪙`,
        canBuyFert,
        false,
        () => {
          const res = MarketEngine.buyGoldenFertilizer(marketState, store.getState().status);
          if (res.ok) {
            persistMarketState(res.state);
            showToast('🌱 Altın Gübre Hazır!', [
              { icon: '🌱', label: 'Altın Gübre', sublabel: 'Sonraki hasatta aktif' }
            ]);
          }
        }
      )
    );

    // 4. Basket Capacity Upgrade
    const nextUpgrade = MarketEngine.getNextBasketUpgrade(marketState);
    const canUpgrade =
      marketOpen && nextUpgrade !== null && marketState.coins >= nextUpgrade.price;
    el.marketGrid.appendChild(
      createMarketCard(
        nextUpgrade
          ? `🧺 Sepet Genişlet (${marketState.basketCapacity} → ${nextUpgrade.capacity})`
          : `🧺 Maksimum Sepet (${marketState.basketCapacity})`,
        nextUpgrade
          ? '10\'lu Büyük Hasat Sepeti için daha fazla meyve yuvası açar.'
          : 'Tüm sepet yuvaları açıldı!',
        nextUpgrade ? `${nextUpgrade.price} 🪙` : 'Maks',
        canUpgrade,
        false,
        () => {
          const res = MarketEngine.buyBasketUpgrade(marketState, store.getState().status);
          if (res.ok) {
            persistMarketState(res.state);
            showToast('🧺 Sepet Genişletildi!', [
              { icon: '🧺', label: `${res.state.basketCapacity} Yuva`, sublabel: 'Daha büyük kombolar!' }
            ]);
          }
        }
      )
    );

    // 5. OLED Themes
    el.themeGrid.replaceChildren();
    for (const theme of Object.values(THEMES)) {
      const unlocked = marketState.unlockedThemes.includes(theme.id);
      const equipped = marketState.activeTheme === theme.id;
      const canAction =
        marketOpen && !equipped && (unlocked || marketState.coins >= theme.price);
      const btnLabel = equipped ? 'Aktif' : unlocked ? 'Kullan' : `${theme.price} 🪙`;

      el.themeGrid.appendChild(
        createMarketCard(
          `🎨 ${theme.name}`,
          theme.description,
          btnLabel,
          canAction,
          equipped,
          () => {
            const res = MarketEngine.buyOrEquipTheme(
              marketState,
              theme.id,
              store.getState().status
            );
            if (res.ok) {
              persistMarketState(res.state);
            }
          }
        )
      );
    }
  }

  function createMarketCard(
    titleText: string,
    descText: string,
    btnText: string,
    enabled: boolean,
    highlight: boolean,
    onClick: () => void
  ): HTMLElement {
    const card = document.createElement('div');
    card.className = highlight ? 'market-card highlight' : 'market-card';

    const title = document.createElement('div');
    title.className = 'fruit-title';
    title.textContent = titleText;

    const desc = document.createElement('div');
    desc.className = 'fruit-meta';
    desc.textContent = descText;

    const btn = document.createElement('button');
    btn.className = 'btn btn-sm btn-primary';
    btn.textContent = btnText;
    btn.disabled = !enabled;
    btn.addEventListener('click', () => {
      HardwareManager.triggerVibration(btn);
      onClick();
    });

    card.append(title, desc, btn);
    return card;
  }

  async function renderEncyclopediaAndBadges(): Promise<void> {
    // Encyclopedia (10 permanent discoveries)
    const discovered = new Set<FruitId>(marketState.encyclopedia);
    el.encyclopediaCount.textContent = `${discovered.size} / ${FRUIT_IDS.length}`;
    el.encyclopediaGrid.replaceChildren();

    for (const id of FRUIT_IDS) {
      const def = FRUITS[id];
      const isDiscovered = discovered.has(id);
      const card = document.createElement('div');
      card.className = isDiscovered ? 'fruit-card' : 'fruit-card locked';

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
    }

    // Original 12 Canonical Badges (Extra Tab)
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

    // 30-day Focus Heatmap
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

  async function renderHub(): Promise<void> {
    const state = store.getState();
    const marketOpen = MarketEngine.canAccessMarket(state.status);
    el.tabMarket.disabled = !marketOpen;
    el.tabMarket.textContent = marketOpen ? '🏪 Pazar' : '🔒 Pazar';
    el.marketLockBanner.style.display = marketOpen ? 'none' : 'block';

    if (!marketOpen && activeTab === 'market') {
      switchTab('basket');
    }

    updateWalletBar();
    renderBasketTab(state.status);
    renderMarketTab(state);
    await renderEncyclopediaAndBadges();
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
      document.body.className = state.mode;
      const modeImage = getAssetUrl(state.mode === MODE.KIWI ? 'kiwi.png' : 'strawberry.png');
      el.uiModeIcon.src = modeImage;
      el.ambientModeIcon.src = modeImage;

      el.modeInputs.forEach((input) => {
        input.checked = input.value === state.mode;
      });
      domCache.mode = state.mode;
    }

    // Lock / unlock market triggers whenever WORKING status changes
    const marketLocked = !MarketEngine.canAccessMarket(state.status);
    if (domCache.marketLocked !== marketLocked) {
      domCache.marketLocked = marketLocked;
      updateWalletBar();
      el.tabMarket.disabled = marketLocked;
      el.tabMarket.textContent = marketLocked ? '🔒 Pazar' : '🏪 Pazar';
      el.marketLockBanner.style.display = marketLocked ? 'block' : 'none';
      if (marketLocked && el.badgeShowcase.style.display !== 'none') {
        if (activeTab === 'market') {
          el.badgeShowcase.style.display = 'none';
        } else {
          renderBasketTab(state.status);
        }
      }
    }

    // 2. Ambient Mode branch
    if (ambientMode) {
      const timeToDisplay = state.status === STATUS.WORKING ? state.workTime : state.breakCredit;
      const ambientTimeStr = formatTime(timeToDisplay);
      if (domCache.ambientTimeText !== ambientTimeStr) {
        el.ambientTime.textContent = ambientTimeStr;
        domCache.ambientTimeText = ambientTimeStr;
      }

      const modeText = state.mode === MODE.KIWI ? '🥝 Kivi' : '🍓 Çilek';
      const ambientStatusStr = `${modeText} • ${state.status}`;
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
      if (el.badgeShowcase.style.display !== 'none' && activeTab === 'market') {
        renderMarketTab(state);
      }
    }
  }

  function exitAmbientMode(shouldRender = true): void {
    if (!ambientMode) return;
    ambientMode = false;
    el.ambientHud.style.display = 'none';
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

    HardwareManager.setAwakeMode(store.getState().status !== STATUS.IDLE);
    resetRenderCache();
    if (shouldRender) {
      renderUI(store.getState());
    }
  }

  function enterAmbientMode(): void {
    if (ambientMode) return;
    ambientMode = true;
    HardwareManager.triggerVibration();
    el.ambientHud.style.display = 'flex';
    mainCard.style.display = 'none';
    el.topActions.style.display = 'none';
    el.badgeShowcase.style.display = 'none';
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

    HardwareManager.setAwakeMode(true);
    resetRenderCache();
    renderUI(store.getState());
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
    HardwareManager.setAwakeMode(state.status !== STATUS.IDLE || ambientMode);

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

  // Initial theme & wallet render
  applyTheme(marketState.activeTheme);
  updateWalletBar();

  // Subscribe to Store
  store.subscribe((state) => {
    handleStateEffects(state);
    renderUI(state);
  });

  // Tick orchestrator (1 Hz) + immediate catch-up & decay check on foreground return
  setInterval(() => {
    store.dispatch('TICK');
  }, 1000);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      store.dispatch('TICK');
      runIdleDecayCheck();
    }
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

  const handleFullscreenChange = (): void => {
    const isFullscreen = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    if (!isFullscreen && ambientMode) {
      exitAmbientMode();
    }
  };
  document.addEventListener('fullscreenchange', handleFullscreenChange);
  document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

  // Control buttons
  el.btnWork.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnWork);
    el.badgeShowcase.style.display = 'none';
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

  // Hub modal triggers & tabs
  el.btnShowcase.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnShowcase);
    switchTab('basket');
    el.badgeShowcase.style.display = 'flex';
    void renderHub();
  });

  el.btnMarket.addEventListener('click', () => {
    if (!MarketEngine.canAccessMarket(store.getState().status)) {
      return;
    }
    HardwareManager.triggerVibration(el.btnMarket);
    switchTab('market');
    el.badgeShowcase.style.display = 'flex';
    void renderHub();
  });

  el.tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab as HubTab | undefined;
      if (!tab || btn.disabled) return;
      HardwareManager.triggerVibration(btn);
      switchTab(tab);
      if (tab === 'market') {
        renderMarketTab(store.getState());
      } else if (tab === 'basket') {
        renderBasketTab(store.getState().status);
      }
    });
  });

  el.btnCloseShowcase.addEventListener('click', () => {
    HardwareManager.triggerVibration(el.btnCloseShowcase);
    el.badgeShowcase.style.display = 'none';
  });

  // Backup UI Handlers
  el.btnExport.addEventListener('click', async () => {
    HardwareManager.triggerVibration(el.btnExport);
    try {
      await StorageManager.exportData();
      el.lastBackupDate.textContent = StorageManager.getLastBackupDateStr();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bilinmeyen hata';
      alert(`Yedekleme hatası: ${message}`);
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
      applyTheme(marketState.activeTheme);
      updateWalletBar();

      const allSessions = await StorageManager.getAllSessions();
      const stats = StorageManager.getStats();
      const reconciled = BadgeEngine.evaluateHistory(allSessions, stats);
      const merged = [...new Set([...StorageManager.getUnlockedBadges(), ...reconciled])];
      StorageManager.saveUnlockedBadges(merged);

      el.lastBackupDate.textContent = StorageManager.getLastBackupDateStr();
      await renderHub();
      alert('Yedek başarıyla geri yüklendi!');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bilinmeyen hata';
      alert(`Geri yükleme hatası: ${message}`);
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
    if (el.badgeShowcase.style.display !== 'none') {
      el.badgeShowcase.style.display = 'none';
    }
    if (el.backupReminder.style.display !== 'none') {
      el.backupReminder.style.display = 'none';
    }
  });

  // Evaluate any offline freshness/inactivity decay on startup
  runIdleDecayCheck();
}

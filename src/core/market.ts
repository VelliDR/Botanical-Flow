import {
  FRUITS,
  FRUIT_IDS,
  isFruitId,
  type BasketItem,
  type DailyClaimMap,
  type DecayTimestamps,
  type FruitId,
  type FruitLossTrigger
} from './fruits.ts';
import { STATUS, type Status } from './store.ts';

export type ThemeId = 'default' | 'golden_seed' | 'night_forest' | 'sakura_garden';

export const THEMES = {
  default: {
    id: 'default' as ThemeId,
    name: 'Doğal Mod (Varsayılan)',
    price: 0,
    description: 'Kivi yeşili ve Çilek pembesi arasında dinamik geçiş'
  },
  golden_seed: {
    id: 'golden_seed' as ThemeId,
    name: 'Altın Çekirdek',
    price: 200,
    description: 'Sıcak amber-altın parıltılı OLED odak teması'
  },
  night_forest: {
    id: 'night_forest' as ThemeId,
    name: 'Gece Ormanı',
    price: 320,
    description: 'Derin zümrüt ve ay ışığı tonlarında sakin tema'
  },
  sakura_garden: {
    id: 'sakura_garden' as ThemeId,
    name: 'Sakura Bahçesi',
    price: 450,
    description: 'Yumuşak kiraz çiçeği parıltılı bahar teması'
  }
} as const;

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(THEMES, value);
}

export interface BasketRecipe {
  readonly id: 'morning_breeze' | 'night_garden' | 'balance_basket' | 'royal_harvest';
  readonly name: string;
  readonly icon: string;
  readonly ingredients: readonly FruitId[];
  readonly multiplier: number;
  readonly description: string;
}

export const BASKET_RECIPES: readonly BasketRecipe[] = [
  {
    id: 'morning_breeze',
    name: 'Sabah Esintisi Sepeti',
    icon: '☀️',
    ingredients: ['kiwi', 'lemon', 'tangerine'],
    multiplier: 1.35,
    description: 'Kivi + Limon + Mandalina'
  },
  {
    id: 'night_garden',
    name: 'Gece Bahçesi Sepeti',
    icon: '🌙',
    ingredients: ['strawberry', 'blueberry', 'pineapple'],
    multiplier: 1.45,
    description: 'Çilek + Yaban Mersini + Ananas'
  },
  {
    id: 'balance_basket',
    name: 'Denge Sepeti',
    icon: '⚖️',
    ingredients: ['kiwi', 'strawberry', 'peach', 'grape'],
    multiplier: 1.5,
    description: 'Kivi + Çilek + Şeftali + Üzüm'
  },
  {
    id: 'royal_harvest',
    name: "10'lu Büyük Hasat Sepeti",
    icon: '👑',
    ingredients: FRUIT_IDS,
    multiplier: 2.2,
    description: '10 farklı meyvenin her birinden 1 adet'
  }
] as const;

export const MARKET_PRICES = {
  BREAK_CREDIT_5M: 40, // +5 min (300s) break credit during BREAK only
  FRIDGE_SHIELD: 60, // Protects basket against 1 loss event (max 3)
  GOLDEN_FERTILIZER: 45, // Next harvest earns +30% golden value (max 3)
  BASKET_UPGRADE_TIERS: [
    { capacity: 8, price: 120 },
    { capacity: 10, price: 260 },
    { capacity: 12, price: 500 }
  ]
} as const;

export const MARKET_LIMITS = {
  BASE_CAPACITY: 6,
  MAX_SHIELD_STACK: 3,
  MAX_FERTILIZER_STACK: 3,
  BREAK_CREDIT_SECONDS: 5 * 60,
  GOLDEN_MULTIPLIER: 1.3,
  OVERFLOW_SELL_RATIO: 0.5
} as const;

export interface MarketState {
  coins: number;
  basket: BasketItem[];
  basketCapacity: number;
  encyclopedia: FruitId[];
  fridgeShields: number;
  goldenFertilizers: number;
  unlockedThemes: ThemeId[];
  activeTheme: ThemeId;
  dailyClaims: DailyClaimMap;
  decay: DecayTimestamps;
  totalSoldFruits: number;
  totalRecipesSold: number;
  royalHarvestSoldCount: number;
  consecutiveDebtBreaks: number;
}

export function createDefaultMarketState(): MarketState {
  return {
    coins: 0,
    basket: [],
    basketCapacity: MARKET_LIMITS.BASE_CAPACITY,
    encyclopedia: [],
    fridgeShields: 0,
    goldenFertilizers: 0,
    unlockedThemes: ['default'],
    activeTheme: 'default',
    dailyClaims: {},
    decay: {
      lastDaytimeSessionAt: null,
      lastValidSessionAt: null,
      lastValidSessionDay: null,
      lastStreakBreakDay: null,
      lastLemonDecayAt: null,
      lastPineappleDecayAt: null,
      lastDragonDecayAt: null
    },
    totalSoldFruits: 0,
    totalRecipesSold: 0,
    royalHarvestSoldCount: 0,
    consecutiveDebtBreaks: 0
  };
}

let uidCounter = 0;
function createItemUid(now: number, fruitId: FruitId): string {
  uidCounter = (uidCounter + 1) % 100_000;
  return `${fruitId}_${now}_${uidCounter}`;
}

export function getItemSellValue(item: BasketItem): number {
  const base = FRUITS[item.fruitId].baseValue;
  return item.golden ? Math.round(base * MARKET_LIMITS.GOLDEN_MULTIPLIER) : base;
}

export interface HarvestOutcome {
  state: MarketState;
  addedToBasket: BasketItem[];
  overflowSold: { fruitId: FruitId; coins: number }[];
  newlyDiscovered: FruitId[];
  usedFertilizer: boolean;
}

export interface LossOutcome {
  state: MarketState;
  lost: { fruitId: FruitId; count: number; reason: string }[];
  shielded: { fruitId: FruitId; reason: string }[];
}

export interface TradeResult {
  ok: boolean;
  reason?: string;
  coinsDelta?: number;
  state: MarketState;
}

export class MarketEngine {
  /**
   * Adds harvested fruits to basket, registers encyclopedia discoveries permanently,
   * consumes 1 golden fertilizer if stocked, and sells overflow at 50% value if basket is full.
   */
  static applyHarvest(
    current: MarketState,
    fruitIds: FruitId[],
    now: number = Date.now()
  ): HarvestOutcome {
    if (fruitIds.length === 0) {
      return {
        state: current,
        addedToBasket: [],
        overflowSold: [],
        newlyDiscovered: [],
        usedFertilizer: false
      };
    }

    const encyclopediaSet = new Set<FruitId>(current.encyclopedia);
    const newlyDiscovered: FruitId[] = [];
    const nextBasket = [...current.basket];
    const addedToBasket: BasketItem[] = [];
    const overflowSold: { fruitId: FruitId; coins: number }[] = [];
    let coins = current.coins;

    const useFertilizer = current.goldenFertilizers > 0;
    const nextFertilizers = useFertilizer ? current.goldenFertilizers - 1 : 0;

    for (const fruitId of fruitIds) {
      if (!isFruitId(fruitId)) continue;
      if (!encyclopediaSet.has(fruitId)) {
        encyclopediaSet.add(fruitId);
        newlyDiscovered.push(fruitId);
      }

      if (nextBasket.length < current.basketCapacity) {
        const item: BasketItem = {
          uid: createItemUid(now, fruitId),
          fruitId,
          harvestedAt: now,
          ...(useFertilizer ? { golden: true } : {})
        };
        nextBasket.push(item);
        addedToBasket.push(item);
      } else {
        const base = FRUITS[fruitId].baseValue;
        const overflowCoins = Math.max(
          1,
          Math.floor(
            base *
              (useFertilizer ? MARKET_LIMITS.GOLDEN_MULTIPLIER : 1) *
              MARKET_LIMITS.OVERFLOW_SELL_RATIO
          )
        );
        coins += overflowCoins;
        overflowSold.push({ fruitId, coins: overflowCoins });
      }
    }

    return {
      state: {
        ...current,
        coins,
        basket: nextBasket,
        encyclopedia: [...encyclopediaSet],
        goldenFertilizers: nextFertilizers
      },
      addedToBasket,
      overflowSold,
      newlyDiscovered,
      usedFertilizer: useFertilizer
    };
  }

  /**
   * Applies fruit loss triggers to the basket (Encyclopedia remains permanent).
   * Consumes a Fridge Shield ONLY if the target fruit actually exists in the basket.
   * When shielded against an aging loss (e.g. Watermelon 5d), refreshes the oldest item's timer.
   */
  static applyLosses(
    current: MarketState,
    triggers: FruitLossTrigger[],
    now: number = Date.now()
  ): LossOutcome {
    if (triggers.length === 0 || current.basket.length === 0) {
      return { state: current, lost: [], shielded: [] };
    }

    let nextBasket = [...current.basket];
    let shields = current.fridgeShields;
    const lost: { fruitId: FruitId; count: number; reason: string }[] = [];
    const shielded: { fruitId: FruitId; reason: string }[] = [];

    for (const trigger of triggers) {
      const matchingIndices: number[] = [];
      nextBasket.forEach((item, idx) => {
        if (item.fruitId === trigger.fruitId) {
          matchingIndices.push(idx);
        }
      });

      if (matchingIndices.length === 0) {
        continue;
      }

      if (shields > 0) {
        shields -= 1;
        shielded.push({ fruitId: trigger.fruitId, reason: trigger.reason });
        // Refresh harvestedAt on matching items so an aging/decay trigger does not immediately re-fire
        nextBasket = nextBasket.map((item) =>
          item.fruitId === trigger.fruitId ? { ...item, harvestedAt: now } : item
        );
        continue;
      }

      // Sort matching items FIFO (oldest harvestedAt removed first)
      const sortedMatches = matchingIndices
        .map((idx) => ({ idx, item: nextBasket[idx]! }))
        .sort((a, b) => a.item.harvestedAt - b.item.harvestedAt);

      const removeCount = trigger.halfStack
        ? Math.max(1, Math.ceil(sortedMatches.length / 2))
        : Math.min(trigger.count, sortedMatches.length);

      const removeIdxSet = new Set(sortedMatches.slice(0, removeCount).map((m) => m.idx));
      nextBasket = nextBasket.filter((_, idx) => !removeIdxSet.has(idx));
      lost.push({ fruitId: trigger.fruitId, count: removeCount, reason: trigger.reason });
    }

    return {
      state: {
        ...current,
        basket: nextBasket,
        fridgeShields: shields
      },
      lost,
      shielded
    };
  }

  static canAccessMarket(status: Status): boolean {
    return status !== STATUS.WORKING;
  }

  static canBuyBreakCredit(status: Status): boolean {
    return status === STATUS.BREAK;
  }

  static sellItem(current: MarketState, uid: string, status: Status): TradeResult {
    if (!this.canAccessMarket(status)) {
      return { ok: false, reason: 'Odaklanırken pazar işlemleri kapalıdır.', state: current };
    }

    const idx = current.basket.findIndex((item) => item.uid === uid);
    if (idx === -1) {
      return { ok: false, reason: 'Meyve sepette bulunamadı.', state: current };
    }

    const item = current.basket[idx]!;
    const earned = getItemSellValue(item);
    const nextBasket = current.basket.filter((_, i) => i !== idx);

    return {
      ok: true,
      coinsDelta: earned,
      state: {
        ...current,
        coins: current.coins + earned,
        basket: nextBasket,
        totalSoldFruits: current.totalSoldFruits + 1
      }
    };
  }

  static getRecipePreview(
    current: MarketState,
    recipe: BasketRecipe
  ): { canCraft: boolean; payout: number; missing: FruitId[]; matchedUids: string[] } {
    const usedUids = new Set<string>();
    const matchedItems: BasketItem[] = [];
    const missing: FruitId[] = [];

    // FIFO: pick oldest matching specimen for each required ingredient
    const sortedBasket = [...current.basket].sort((a, b) => a.harvestedAt - b.harvestedAt);

    for (const neededId of recipe.ingredients) {
      const found = sortedBasket.find(
        (item) => item.fruitId === neededId && !usedUids.has(item.uid)
      );
      if (found) {
        usedUids.add(found.uid);
        matchedItems.push(found);
      } else {
        missing.push(neededId);
      }
    }

    const rawSum =
      missing.length === 0
        ? matchedItems.reduce((sum, item) => sum + getItemSellValue(item), 0)
        : recipe.ingredients.reduce((sum, id) => sum + FRUITS[id].baseValue, 0);

    return {
      canCraft: missing.length === 0,
      payout: Math.round(rawSum * recipe.multiplier),
      missing,
      matchedUids: matchedItems.map((m) => m.uid)
    };
  }

  static sellRecipe(
    current: MarketState,
    recipeId: BasketRecipe['id'],
    status: Status
  ): TradeResult {
    if (!this.canAccessMarket(status)) {
      return { ok: false, reason: 'Odaklanırken pazar işlemleri kapalıdır.', state: current };
    }

    const recipe = BASKET_RECIPES.find((r) => r.id === recipeId);
    if (!recipe) {
      return { ok: false, reason: 'Sepet tarifi bulunamadı.', state: current };
    }

    const preview = this.getRecipePreview(current, recipe);
    if (!preview.canCraft) {
      return { ok: false, reason: 'Bu sepet tarifi için sepette yeterli meyve yok.', state: current };
    }

    const usedSet = new Set(preview.matchedUids);
    const nextBasket = current.basket.filter((item) => !usedSet.has(item.uid));

    return {
      ok: true,
      coinsDelta: preview.payout,
      state: {
        ...current,
        coins: current.coins + preview.payout,
        basket: nextBasket,
        totalSoldFruits: current.totalSoldFruits + preview.matchedUids.length,
        totalRecipesSold: current.totalRecipesSold + 1,
        royalHarvestSoldCount:
          recipe.id === 'royal_harvest'
            ? current.royalHarvestSoldCount + 1
            : current.royalHarvestSoldCount
      }
    };
  }

  static buyBreakCredit(
    current: MarketState,
    status: Status,
    applyCreditToStore: (seconds: number) => boolean
  ): TradeResult {
    if (!this.canBuyBreakCredit(status)) {
      return {
        ok: false,
        reason: 'Mola kredisi yalnızca mola zamanındayken satın alınabilir.',
        state: current
      };
    }

    if (current.coins < MARKET_PRICES.BREAK_CREDIT_5M) {
      return { ok: false, reason: 'Yetersiz Tohum Altını.', state: current };
    }

    const applied = applyCreditToStore(MARKET_LIMITS.BREAK_CREDIT_SECONDS);
    if (!applied) {
      return {
        ok: false,
        reason: 'Mola kredisi zaten 75 dk tavanında veya uygulanamadı.',
        state: current
      };
    }

    return {
      ok: true,
      coinsDelta: -MARKET_PRICES.BREAK_CREDIT_5M,
      state: {
        ...current,
        coins: current.coins - MARKET_PRICES.BREAK_CREDIT_5M
      }
    };
  }

  static buyFridgeShield(current: MarketState, status: Status): TradeResult {
    if (!this.canAccessMarket(status)) {
      return { ok: false, reason: 'Odaklanırken pazar işlemleri kapalıdır.', state: current };
    }
    if (current.fridgeShields >= MARKET_LIMITS.MAX_SHIELD_STACK) {
      return { ok: false, reason: 'Soğutucu Kalkanı maksimum stokta (3/3).', state: current };
    }
    if (current.coins < MARKET_PRICES.FRIDGE_SHIELD) {
      return { ok: false, reason: 'Yetersiz Tohum Altını.', state: current };
    }

    return {
      ok: true,
      coinsDelta: -MARKET_PRICES.FRIDGE_SHIELD,
      state: {
        ...current,
        coins: current.coins - MARKET_PRICES.FRIDGE_SHIELD,
        fridgeShields: current.fridgeShields + 1
      }
    };
  }

  static buyGoldenFertilizer(current: MarketState, status: Status): TradeResult {
    if (!this.canAccessMarket(status)) {
      return { ok: false, reason: 'Odaklanırken pazar işlemleri kapalıdır.', state: current };
    }
    if (current.goldenFertilizers >= MARKET_LIMITS.MAX_FERTILIZER_STACK) {
      return { ok: false, reason: 'Altın Gübre maksimum stokta (3/3).', state: current };
    }
    if (current.coins < MARKET_PRICES.GOLDEN_FERTILIZER) {
      return { ok: false, reason: 'Yetersiz Tohum Altını.', state: current };
    }

    return {
      ok: true,
      coinsDelta: -MARKET_PRICES.GOLDEN_FERTILIZER,
      state: {
        ...current,
        coins: current.coins - MARKET_PRICES.GOLDEN_FERTILIZER,
        goldenFertilizers: current.goldenFertilizers + 1
      }
    };
  }

  static getNextBasketUpgrade(
    current: MarketState
  ): { capacity: number; price: number } | null {
    return (
      MARKET_PRICES.BASKET_UPGRADE_TIERS.find((tier) => tier.capacity > current.basketCapacity) ??
      null
    );
  }

  static buyBasketUpgrade(current: MarketState, status: Status): TradeResult {
    if (!this.canAccessMarket(status)) {
      return { ok: false, reason: 'Odaklanırken pazar işlemleri kapalıdır.', state: current };
    }
    const nextTier = this.getNextBasketUpgrade(current);
    if (!nextTier) {
      return { ok: false, reason: 'Sepet kapasitesi zaten maksimum seviyede.', state: current };
    }
    if (current.coins < nextTier.price) {
      return { ok: false, reason: 'Yetersiz Tohum Altını.', state: current };
    }

    return {
      ok: true,
      coinsDelta: -nextTier.price,
      state: {
        ...current,
        coins: current.coins - nextTier.price,
        basketCapacity: nextTier.capacity
      }
    };
  }

  static buyOrEquipTheme(current: MarketState, themeId: ThemeId, status: Status): TradeResult {
    if (!this.canAccessMarket(status)) {
      return { ok: false, reason: 'Odaklanırken pazar işlemleri kapalıdır.', state: current };
    }
    if (!isThemeId(themeId)) {
      return { ok: false, reason: 'Geçersiz tema.', state: current };
    }

    if (current.unlockedThemes.includes(themeId)) {
      return {
        ok: true,
        coinsDelta: 0,
        state: {
          ...current,
          activeTheme: themeId
        }
      };
    }

    const theme = THEMES[themeId];
    if (current.coins < theme.price) {
      return { ok: false, reason: 'Yetersiz Tohum Altını.', state: current };
    }

    return {
      ok: true,
      coinsDelta: -theme.price,
      state: {
        ...current,
        coins: current.coins - theme.price,
        unlockedThemes: [...current.unlockedThemes, themeId],
        activeTheme: themeId
      }
    };
  }
}

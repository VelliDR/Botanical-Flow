import { beforeEach, describe, expect, it } from 'vitest';
import { AccrualEngine } from '../src/core/accrual.ts';
import { FRUIT_IDS } from '../src/core/fruits.ts';
import {
  MARKET_PRICES,
  MarketEngine,
  createDefaultMarketState,
  type MarketState
} from '../src/core/market.ts';
import { STATUS, Store } from '../src/core/store.ts';

describe('MarketEngine', () => {
  let state: MarketState;

  beforeEach(() => {
    localStorage.clear();
    state = createDefaultMarketState();
  });

  it('harvests fruits into basket, records permanent encyclopedia discovery, applies fertilizer, and auto-sells overflow at 50%', () => {
    state.goldenFertilizers = 1;
    state.basketCapacity = 2;

    const h1 = MarketEngine.applyHarvest(state, ['kiwi', 'strawberry', 'dragonfruit'], 1000);
    expect(h1.usedFertilizer).toBe(true);
    expect(h1.state.goldenFertilizers).toBe(0);
    expect(h1.state.basket).toHaveLength(2);
    expect(h1.state.basket[0]!.golden).toBe(true);
    expect(h1.state.encyclopedia).toEqual(['kiwi', 'strawberry', 'dragonfruit']);
    // Overflow dragonfruit (140 * 1.3 * 0.5 = 91)
    expect(h1.overflowSold).toEqual([{ fruitId: 'dragonfruit', coins: 91 }]);
    expect(h1.state.coins).toBe(91);
  });

  it('applies losses FIFO without removing encyclopedia discovery and only consumes shields when fruit is owned', () => {
    state.fridgeShields = 2;
    const h = MarketEngine.applyHarvest(state, ['peach'], 1000);

    // Losing a fruit NOT in basket must NOT consume a shield
    const miss = MarketEngine.applyLosses(
      h.state,
      [{ fruitId: 'kiwi', count: 1, reason: 'Borç' }],
      2000
    );
    expect(miss.state.fridgeShields).toBe(2);
    expect(miss.lost).toHaveLength(0);
    expect(miss.shielded).toHaveLength(0);

    // Losing peach in basket consumes 1 shield and refreshes timestamp
    const shielded = MarketEngine.applyLosses(
      miss.state,
      [{ fruitId: 'peach', count: 1, reason: 'Borç' }],
      5000
    );
    expect(shielded.state.fridgeShields).toBe(1);
    expect(shielded.shielded).toHaveLength(1);
    expect(shielded.state.basket).toHaveLength(1);
    expect(shielded.state.basket[0]!.harvestedAt).toBe(5000);

    // With 0 shields, peach is removed from basket while remaining permanently in encyclopedia
    const noShieldState = { ...shielded.state, fridgeShields: 0 };
    const lost = MarketEngine.applyLosses(
      noShieldState,
      [{ fruitId: 'peach', count: 1, reason: 'Borç' }],
      6000
    );
    expect(lost.state.basket).toHaveLength(0);
    expect(lost.state.encyclopedia).toContain('peach');
    expect(lost.lost).toHaveLength(1);
  });

  it('strictly blocks all marketplace sells and purchases while WORKING', () => {
    const h = MarketEngine.applyHarvest({ ...state, coins: 500 }, ['kiwi', 'lemon', 'tangerine'], 1000);
    const s = h.state;

    expect(MarketEngine.sellItem(s, s.basket[0]!.uid, STATUS.WORKING).ok).toBe(false);
    expect(MarketEngine.sellRecipe(s, 'morning_breeze', STATUS.WORKING).ok).toBe(false);
    expect(MarketEngine.buyBreakCredit(s, STATUS.WORKING, () => true).ok).toBe(false);
    expect(MarketEngine.buyFridgeShield(s, STATUS.WORKING).ok).toBe(false);
    expect(MarketEngine.buyGoldenFertilizer(s, STATUS.WORKING).ok).toBe(false);
    expect(MarketEngine.buyBasketUpgrade(s, STATUS.WORKING).ok).toBe(false);
    expect(MarketEngine.buyOrEquipTheme(s, 'golden_seed', STATUS.WORKING).ok).toBe(false);
  });

  it('allows buying +5 min break credit ONLY during BREAK and guards against MAX_CREDIT cap & exploits', () => {
    const store = new Store();
    const rich = { ...state, coins: 200 };

    // Blocked in IDLE
    const idleAttempt = MarketEngine.buyBreakCredit(rich, STATUS.IDLE, (sec) =>
      store.addPurchasedBreakCredit(sec)
    );
    expect(idleAttempt.ok).toBe(false);
    expect(idleAttempt.state.coins).toBe(200);

    // Work 3 min -> 1 min break credit -> enter BREAK
    store.dispatch('START_WORK', undefined, 0);
    store.dispatch('START_BREAK', undefined, 180_000);
    expect(store.getState().status).toBe(STATUS.BREAK);
    expect(store.getState().breakCredit).toBeCloseTo(60);

    // Buy +5 min during BREAK
    const breakAttempt = MarketEngine.buyBreakCredit(rich, store.getState().status, (sec) =>
      store.addPurchasedBreakCredit(sec, 180_000)
    );
    expect(breakAttempt.ok).toBe(true);
    expect(breakAttempt.state.coins).toBe(200 - MARKET_PRICES.BREAK_CREDIT_5M);
    expect(store.getState().breakCredit).toBeCloseTo(360);

    // At MAX_CREDIT, purchase fails atomically without spending coins
    store.dispatch('STOP', undefined, 180_000);
    localStorage.setItem('bf_break_credit', String(AccrualEngine.MAX_CREDIT));
    const cappedStore = new Store();
    cappedStore.dispatch('START_WORK', undefined, 0);
    cappedStore.dispatch('START_BREAK', undefined, 1000);
    const capAttempt = MarketEngine.buyBreakCredit(rich, STATUS.BREAK, (sec) =>
      cappedStore.addPurchasedBreakCredit(sec, 1000)
    );
    expect(capAttempt.ok).toBe(false);
    expect(capAttempt.state.coins).toBe(200);
  });

  it('crafts and sells combo baskets with bonus multipliers including 10-fruit Royal Harvest', () => {
    state.basketCapacity = 10;
    const h = MarketEngine.applyHarvest(state, [...FRUIT_IDS], 1000);
    const preview = MarketEngine.getRecipePreview(h.state, {
      id: 'royal_harvest',
      name: 'Royal',
      icon: '👑',
      ingredients: FRUIT_IDS,
      multiplier: 2.2,
      description: ''
    });
    expect(preview.canCraft).toBe(true);

    const res = MarketEngine.sellRecipe(h.state, 'royal_harvest', STATUS.IDLE);
    expect(res.ok).toBe(true);
    expect(res.state.basket).toHaveLength(0);
    expect(res.state.royalHarvestSoldCount).toBe(1);
    expect(res.coinsDelta).toBe(Math.round((10 + 12 + 22 + 26 + 28 + 32 + 55 + 65 + 75 + 140) * 2.2));
  });
});

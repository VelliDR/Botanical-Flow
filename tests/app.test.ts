import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatTime, initApp } from '../src/ui/app.ts';

describe('formatTime', () => {
  it('formats zero, minutes, and hours cleanly', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(65)).toBe('01:05');
    expect(formatTime(3661)).toBe('01:01:01');
  });

  it('never produces negative zero (-00:00) when debt is sub-second', () => {
    expect(formatTime(-0.4)).toBe('00:00');
    expect(formatTime(-0.99)).toBe('00:00');
    expect(formatTime(-1)).toBe('-00:01');
    expect(formatTime(-65)).toBe('-01:05');
  });

  it('handles non-finite inputs safely', () => {
    expect(formatTime(Number.NaN)).toBe('00:00');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('00:00');
  });
});

describe('initApp DOM integration', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf-8');
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    document.body.innerHTML = bodyMatch?.[1] ?? '';
    document.body.className = 'kiwi';
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('wires controls, mode switching, timer ticks, showcase, and stop flow', () => {
    initApp();

    const btnWork = document.getElementById('btn-work') as HTMLButtonElement;
    const btnBreak = document.getElementById('btn-break') as HTMLButtonElement;
    const btnStop = document.getElementById('btn-stop') as HTMLButtonElement;
    const timeDisplay = document.getElementById('time-display') as HTMLElement;
    const creditDisplay = document.getElementById('credit-display') as HTMLElement;
    const strawberryRadio = document.querySelector(
      'input[name="mode"][value="strawberry"]'
    ) as HTMLInputElement;
    const backupReminder = document.getElementById('backup-reminder') as HTMLElement;
    const btnAmbient = document.getElementById('btn-ambient') as HTMLButtonElement;
    const ambientHud = document.getElementById('ambient-hud') as HTMLElement;
    const modalBackdrop = document.getElementById('modal-backdrop') as HTMLElement;
    const btnShowcase = document.getElementById('btn-showcase') as HTMLButtonElement;
    const btnMarket = document.getElementById('btn-market') as HTMLButtonElement;
    const tabMarket = document.getElementById('tab-market') as HTMLButtonElement;
    const badgeShowcase = document.getElementById('badge-showcase') as HTMLElement;

    expect(btnWork.style.display).toBe('block');
    expect(btnBreak.style.display).toBe('none');
    expect(btnMarket.disabled).toBe(false);

    // Ambient button enters Ambient HUD and clicking HUD exits cleanly
    btnAmbient.click();
    expect(ambientHud.style.display).toBe('flex');
    expect(document.body.classList.contains('is-ambient')).toBe(true);
    ambientHud.click();
    expect(ambientHud.style.display).toBe('none');
    expect(document.body.classList.contains('is-ambient')).toBe(false);

    // Switch mode to strawberry
    strawberryRadio.checked = true;
    strawberryRadio.dispatchEvent(new Event('change'));
    expect(document.body.classList.contains('strawberry')).toBe(true);

    // Start work -> Marketplace button & tab MUST be strictly locked while WORKING
    btnWork.click();
    expect(btnWork.style.display).toBe('none');
    expect(btnBreak.style.display).toBe('block');
    expect(btnBreak.disabled).toBe(true);
    expect(btnMarket.disabled).toBe(true);
    expect(tabMarket.disabled).toBe(true);

    vi.advanceTimersByTime(120_000);
    expect(timeDisplay.textContent).toBe('02:00');
    expect(creditDisplay.textContent).toBe('Kredi: 01:00');
    expect(btnBreak.disabled).toBe(false);

    // Open showcase modal and verify tapping backdrop closes it cleanly
    btnShowcase.click();
    expect(badgeShowcase.style.display).toBe('flex');
    expect(modalBackdrop.style.display).toBe('block');
    expect(document.body.classList.contains('modal-open')).toBe(true);
    modalBackdrop.click();
    expect(badgeShowcase.style.display).toBe('none');
    expect(modalBackdrop.style.display).toBe('none');
    expect(document.body.classList.contains('modal-open')).toBe(false);

    // Enter BREAK -> Marketplace unlocks so break credit can be purchased
    btnBreak.click();
    expect(btnMarket.disabled).toBe(false);
    expect(tabMarket.disabled).toBe(false);

    // Stop session -> backup reminder opens
    btnStop.click();
    expect(btnWork.style.display).toBe('block');
    expect(backupReminder.style.display).toBe('flex');
  });

  it('renders fruits inside main-screen mini basket and supports picking & selling from the large woven basket', () => {
    localStorage.setItem(
      'bf_market',
      JSON.stringify({
        coins: 10,
        basketCapacity: 6,
        basket: [
          { uid: 'k1', fruitId: 'kiwi', harvestedAt: Date.now() },
          { uid: 'p1', fruitId: 'peach', harvestedAt: Date.now(), golden: true }
        ],
        encyclopedia: ['kiwi', 'peach']
      })
    );

    initApp();

    // Main screen live mini basket shows both Chibi fruits nestled inside
    const miniDock = document.getElementById('mini-basket-dock') as HTMLButtonElement;
    const miniFruits = document.querySelectorAll('#mini-basket-fruits .mini-fruit-img');
    expect(miniFruits).toHaveLength(2);

    // Tapping mini basket opens the large illustrated woven basket window
    miniDock.click();
    const basketNodes = document.querySelectorAll<HTMLButtonElement>(
      '#basket-fruits-layer .basket-fruit-node'
    );
    expect(basketNodes).toHaveLength(2);

    // Tap golden peach inside basket -> pops up selected and displays sell bar
    basketNodes[1]!.click();
    expect(basketNodes[1]!.classList.contains('selected')).toBe(true);
    const sellBtn = document.querySelector('#basket-selected-bar button') as HTMLButtonElement;
    expect(sellBtn).not.toBeNull();
    expect(sellBtn.disabled).toBe(false);

    // Selling peach awards 36 coins (28 * 1.3 = 36) and updates both large & mini baskets
    sellBtn.click();
    expect(document.querySelectorAll('#basket-fruits-layer .basket-fruit-node')).toHaveLength(1);
    expect(document.querySelectorAll('#mini-basket-fruits .mini-fruit-img')).toHaveLength(1);
    expect(document.getElementById('wallet-coins')?.textContent).toBe('46 🪙');
  });
});

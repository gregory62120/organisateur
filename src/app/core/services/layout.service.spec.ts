import { TestBed } from '@angular/core/testing';

import { LayoutService, SIDEBAR_KEY } from './layout.service';

describe('LayoutService', () => {
  let store: Map<string, string>;
  let media: { matches: boolean; listener?: () => void };

  beforeEach(() => {
    store = new Map();
    media = { matches: false };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    });
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return media.matches;
      },
      addEventListener: (_: string, listener: () => void) => (media.listener = listener),
      removeEventListener: () => (media.listener = undefined),
    }));
  });

  afterEach(() => vi.unstubAllGlobals());

  it('est dépliée par défaut, puis mémorise le repli', () => {
    const layout = TestBed.inject(LayoutService);
    expect(layout.collapsed()).toBe(false);

    layout.toggleSidebar();

    expect(layout.collapsed()).toBe(true);
    expect(store.get(SIDEBAR_KEY)).toBe('true');
  });

  it('retrouve le choix mémorisé', () => {
    store.set(SIDEBAR_KEY, 'true');
    expect(TestBed.inject(LayoutService).collapsed()).toBe(true);
  });

  it('se replie d’office sur écran étroit, sans changer le choix mémorisé', () => {
    const layout = TestBed.inject(LayoutService);

    media.matches = true;
    media.listener?.();
    expect(layout.collapsed()).toBe(true);
    expect(store.has(SIDEBAR_KEY)).toBe(false);

    media.matches = false;
    media.listener?.();
    expect(layout.collapsed()).toBe(false);
  });
});

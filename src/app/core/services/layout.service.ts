import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';

export const SIDEBAR_KEY = 'tf-sidebar-collapsed';

const NARROW_QUERY = '(max-width: 900px)';

/** État de la barre latérale : repliée en icônes par l'utilisateur, ou d'office sur petit écran. */
@Injectable({ providedIn: 'root' })
export class LayoutService {
  private readonly preference = signal(this.restore());

  private readonly narrowState = signal(false);

  /** Écran étroit : la barre est toujours repliée, le bouton n'a pas lieu d'être. */
  readonly narrow = this.narrowState.asReadonly();

  readonly collapsed = computed(() => this.narrowState() || this.preference());

  constructor() {
    const media = globalThis.matchMedia?.(NARROW_QUERY);
    if (media) {
      const update = () => this.narrowState.set(media.matches);
      update();
      media.addEventListener('change', update);
      inject(DestroyRef).onDestroy(() => media.removeEventListener('change', update));
    }
  }

  toggleSidebar(): void {
    this.preference.update((collapsed) => !collapsed);
    try {
      localStorage.setItem(SIDEBAR_KEY, String(this.preference()));
    } catch {
      // Stockage indisponible (navigation privée…) : le choix ne sera pas conservé.
    }
  }

  private restore(): boolean {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === 'true';
    } catch {
      return false;
    }
  }
}

import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { MatTooltip } from '@angular/material/tooltip';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { SearchBar } from '../search-bar/search-bar';
import { GithubTokenService } from '../../core/services/github-token.service';
import { GithubSyncService, SyncResult } from '../../core/services/github-sync.service';
import { LayoutService } from '../../core/services/layout.service';
import { SettingsService } from '../../core/services/settings.service';
import { StorageService } from '../../core/services/storage.service';

@Component({
  selector: 'app-sidebar',

  standalone: true,

  imports: [RouterLink, RouterLinkActive, SearchBar, MatTooltip],

  templateUrl: './sidebar.html',
  styleUrl: './sidebar.scss',
  host: { '[class.collapsed]': 'collapsed()' },
})
export class Sidebar {
  private readonly DEFAULT_CONFIG: string = `
  {
  "github": {
    "owner": "gregory62120",
    "repo": "sauvegarde-organisateur",
    "branch": "main"
  }
}
  `;
  private readonly githubSync = inject(GithubSyncService);
  private readonly githubToken = inject(GithubTokenService);
  private readonly storageService = inject(StorageService);

  readonly syncing = this.githubSync.syncing;

  readonly pulling = this.githubSync.pulling;

  private readonly settings = inject(SettingsService);

  readonly collapsed = inject(LayoutService).collapsed;

  private readonly injector = inject(Injector);

  private readonly nav = viewChild.required<ElementRef<HTMLElement>>('nav');

  /** Position et hauteur de l'onglet derrière le lien actif ; `null` si aucun lien n'est actif. */
  readonly tab = signal<{ top: number; height: number } | null>(null);

  /** Les déplacements ne sont animés qu'une fois l'onglet posé une première fois. */
  readonly animated = signal(false);

  /** Entrées du menu ; « Rapports » n'apparaît que si l'option est activée dans les paramètres. */
  readonly menu = computed(() => {
    const reports = this.settings.reportsEnabled()
      ? [{ label: 'Rapports', icon: 'monitoring', url: '/reports' }]
      : [];
    return [
      { label: 'Dashboard', icon: 'dashboard', url: '/dashboard' },
      { label: 'Kanban', icon: 'view_kanban', url: '/kanban' },
      { label: 'Calendrier', icon: 'calendar_month', url: '/calendar' },
      { label: 'Mes heures', icon: 'schedule', url: '/hours' },
      { label: 'Temps passé', icon: 'hourglass_top', url: '/time' },
      { label: 'Gantt', icon: 'timeline', url: '/gantt' },
      ...reports,
      { label: 'Documents', icon: 'folder', url: '/documents' },
      { label: 'Recherche', icon: 'search', url: '/search' },
      { label: 'Equipe', icon: 'group', url: '/users' },
      { label: 'Paramètres', icon: 'settings', url: '/settings' },
    ];
  });

  constructor() {
    this.loadConfig();

    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      this.placeTab();
      // Une entrée ajoutée ou retirée (Rapports) décale les liens sans changer de page.
      if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(() => this.placeTab());
        observer.observe(this.nav().nativeElement);
        destroyRef.onDestroy(() => observer.disconnect());
      }
    });
  }

  /**
   * L'ancien lien se désactive avant que le nouveau ne s'active : on attend le rendu pour ne pas
   * voir passer un état sans lien actif, qui couperait l'animation.
   */
  onActiveChange(): void {
    afterNextRender(() => this.placeTab(), { injector: this.injector });
  }

  /** Aligne l'onglet sur le lien actif. */
  placeTab(): void {
    const link = this.nav().nativeElement.querySelector<HTMLElement>('a.active');
    if (!link) {
      this.tab.set(null);
      this.animated.set(false);
      return;
    }
    const current = this.tab();
    if (current?.top === link.offsetTop && current.height === link.offsetHeight) {
      return;
    }
    this.animated.set(current !== null);
    this.tab.set({ top: link.offsetTop, height: link.offsetHeight });
  }

  async loadConfig() {
    effect(async () => {
      const count = this.storageService.projectOpened();
      if (count > 0) {
        let configContent;

        try {
          configContent = await this.storageService.read('config.json');
        } catch (error) {
          configContent = this.DEFAULT_CONFIG;
        }

        if (configContent) {
          try {
            const config = JSON.parse(configContent);
            this.githubSync.setConfig({
              owner: config.github.owner,
              repo: config.github.repo,
              branch: config.github.branch,
            });
          } catch (error) {
            console.error('Error parsing config.json', error);
          }
        }
      }
    });
  }

  async synchronize(): Promise<void> {
    const token = await this.githubToken.request('envoyer');

    if (!token) {
      return;
    }

    try {
      this.report(await this.githubSync.sync(token));
    } catch (error) {
      console.error(error);

      this.offerToForget(token, error);
      alert(error instanceof Error ? error.message : 'Erreur lors de la synchronisation.');
    }
  }

  async pullFromGithub() {
    try {
      const token = await this.githubToken.request('récupérer');

      if (!token) {
        return;
      }

      let result: SyncResult;
      try {
        result = await this.githubSync.pull(token);
      } catch (error) {
        this.offerToForget(token, error);
        throw error;
      }
      this.report(result);
    } catch (error) {
      console.error('Erreur lors de la récupération GitHub', error);
      // Sur tablette il n'y a pas de console : l'échec doit être visible.
      alert(
        `La récupération depuis GitHub a échoué : ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  private report({ cancelled, received, sent, pushed }: SyncResult) {
    if (cancelled) {
      return;
    }
    const lines = [
      received.length ? `Repris de GitHub : ${received.join(', ')}.` : '',
      sent.length ? `Envoyé : ${sent.join(', ')}.` : '',
    ].filter(Boolean);
    if (!lines.length && !pushed) {
      lines.push('Tout était déjà à jour.');
    }
    alert(['Synchronisation terminée.', ...lines].join('\n'));
  }

  /** Si GitHub refuse le token mémorisé (401), on propose de l'oublier pour ne pas le reproposer. */
  private offerToForget(token: string, error: unknown) {
    const refused = error instanceof Error && /GitHub API 401/.test(error.message);
    if (
      refused &&
      token === this.githubToken.saved() &&
      confirm('GitHub a refusé le token enregistré. Voulez-vous l’oublier ?')
    ) {
      this.githubToken.forget();
    }
  }
}

import { Injectable, Injector, inject, signal } from '@angular/core';

import {
  canonical,
  Choices,
  Conflict,
  Item,
  MassDeletion,
  mergeItems,
  MergeResult,
} from '../models/merge';
import { BackupService } from './backup.service';
import { DOCUMENT_FILE, isBlank } from './document.service';
import { DataFile, parseItems, ProjectDataService, serialize } from './project-data.service';
import { StorageService } from './storage.service';

interface GithubConfig {
  owner: string;
  repo: string;
  branch: string;
}

/** Dernière version commune à ce dossier et à GitHub ; enregistrée dans le projet, jamais envoyée. */
export const SYNC_STATE_FILE = 'sync-state.json';

interface SyncState extends GithubConfig {
  commit: string;
  date: string;
}

export interface SyncResult {
  cancelled: boolean;
  /** Changements repris de GitHub et envoyés, par fichier (« 3 tâches »). */
  received: string[];
  sent: string[];
  /** Un nouvel état a été envoyé à GitHub. */
  pushed: boolean;
}

/** Ce que l'utilisateur doit trancher avant de réunir les deux côtés. */
export interface SyncReview {
  push: boolean;
  remoteDate: string;
  received: string[];
  sent: string[];
  /** Nombre de changements réunis sans question. */
  changes: number;
  conflicts: Conflict[];
  deletions: MassDeletion[];
}

interface FilePlan {
  file: DataFile;
  remoteSha?: string;
  remote: Item[];
  base?: Item[];
  result: MergeResult;
}

class GithubError extends Error {
  constructor(
    readonly status: number,
    text: string,
  ) {
    super(`GitHub API ${status}: ${text}`);
  }
}

/** Empreinte git d'un fichier : la même que celle donnée par GitHub si le contenu est identique. */
async function blobSha(text: string): Promise<string> {
  const content = new TextEncoder().encode(text);
  const header = new TextEncoder().encode(`blob ${content.length}\0`);
  const bytes = new Uint8Array(header.length + content.length);
  bytes.set(header);
  bytes.set(content, header.length);
  const digest = await crypto.subtle.digest('SHA-1', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Synchronisation avec un dépôt GitHub. Les changements faits ici et sur d'autres appareils sont
 * réunis élément par élément, à partir de la dernière version commune ; on ne demande un choix que
 * pour ce qui a été modifié des deux côtés.
 */
@Injectable({
  providedIn: 'root',
})
export class GithubSyncService {
  private readonly data = inject(ProjectDataService);
  private readonly backups = inject(BackupService);
  private readonly storage = inject(StorageService);
  private readonly injector = inject(Injector);

  private readonly syncingState = signal(false);
  readonly syncing = this.syncingState.asReadonly();

  private readonly pullingState = signal(false);
  readonly pulling = this.pullingState.asReadonly();

  private readonly lastSyncState = signal<Date | null>(null);
  readonly lastSync = this.lastSyncState.asReadonly();

  private config: GithubConfig | null = null;

  /**
   * À remplacer plus tard par une configuration provenant
   * du projet.
   */
  setConfig(config: GithubConfig): void {
    this.config = config;
  }

  /** Réunit les deux côtés, ici et sur GitHub. */
  sync(token: string): Promise<SyncResult> {
    return this.run(token, true);
  }

  /** Reprend ici les changements de GitHub, sans rien y envoyer. */
  pull(token: string): Promise<SyncResult> {
    return this.run(token, false);
  }

  private async run(token: string, push: boolean): Promise<SyncResult> {
    if (!this.config) {
      throw new Error('Aucun dépôt GitHub configuré.');
    }
    if (!token) {
      throw new Error('Token GitHub manquant.');
    }
    if (this.syncing() || this.pulling()) {
      throw new Error('Une synchronisation est déjà en cours.');
    }

    const busy = push ? this.syncingState : this.pullingState;
    busy.set(true);
    try {
      const result = await this.synchronize(this.config, token, push);
      if (!result.cancelled) {
        this.lastSyncState.set(new Date());
      }
      return result;
    } finally {
      busy.set(false);
    }
  }

  private async synchronize(
    config: GithubConfig,
    token: string,
    push: boolean,
  ): Promise<SyncResult> {
    const root = this.storage.getRoot();
    if (!root) {
      throw new Error("Ouvrez d'abord un projet.");
    }
    await this.data.ready();
    const unreadable = this.data.files.find((file) => file.source.unreadable);
    if (push && unreadable) {
      throw new Error(`Rien n'a été envoyé : ${unreadable.path} est illisible ici.`);
    }

    // 1. État de GitHub, et dernière version commune.
    const ref = await this.api(config, token, `git/ref/heads/${config.branch}`);
    const head: string = ref.object.sha;
    const commit = await this.api(config, token, `git/commits/${head}`);
    const remoteFiles = await this.tree(config, token, head);
    const baseFiles = await this.baseTree(config, token);
    if (!push && !this.data.files.some((file) => remoteFiles.has(file.path))) {
      throw new Error('Aucune sauvegarde sur GitHub.');
    }

    // 2. Tout est téléchargé et vérifié avant de toucher aux données d'ici.
    const plans = (
      await Promise.all(
        this.data.files.map((file) =>
          this.plan(config, token, file, remoteFiles.get(file.path), baseFiles?.get(file.path)),
        ),
      )
    ).filter((plan) => plan !== null);

    // 3. Choix de l'utilisateur si c'est nécessaire, puis copie de l'état actuel. Tout est recalculé
    // après chaque attente : des données ont pu être modifiées ici entre-temps.
    let choices: Choices = {};
    let backedUp = false;
    let changed: FilePlan[];
    for (;;) {
      await this.data.ready();
      if (this.storage.getRoot() !== root) {
        throw new Error("Synchronisation arrêtée : un autre projet vient d'être ouvert.");
      }
      for (const plan of plans) {
        plan.result = this.merge(plan.file, plan.remote, plan.base, choices);
      }
      const review: SyncReview = {
        push,
        remoteDate: commit.author?.date ?? '',
        received: this.summary(plans, 'received'),
        sent: this.summary(plans, 'sent'),
        changes: plans.reduce((n, { result }) => n + result.received + result.sent, 0),
        conflicts: plans.flatMap((plan) => plan.result.conflicts),
        deletions: plans.flatMap((plan) => plan.result.deletions),
      };
      if ([...review.conflicts, ...review.deletions].some(({ id }) => !(id in choices))) {
        const answer = await this.review(review);
        if (!answer) {
          return { cancelled: true, received: [], sent: [], pushed: false };
        }
        choices = { ...choices, ...answer };
        continue;
      }
      changed = plans.filter(
        ({ file, result }) => canonical(result.items) !== canonical(file.source.items()),
      );
      if (!changed.length || backedUp) {
        break;
      }
      await this.backup();
      backedUp = true;
    }

    // 4. Ici d'abord. Si une écriture échoue on s'arrête là : noter cette version comme commune
    // ferait passer l'ancien contenu du fichier pour un changement à renvoyer.
    await this.data.restore(
      changed.map(({ file, result }) => ({ path: file.path, items: result.items })),
    );
    await this.saveState(config, head);

    // 5. Puis GitHub, s'il manque quelque chose là-bas.
    const outgoing = push
      ? plans.filter(({ remoteSha, remote, result }) =>
          remoteSha ? canonical(result.items) !== canonical(remote) : result.items.length > 0,
        )
      : [];
    if (outgoing.length) {
      const sent = await this.commit(config, token, head, commit.tree.sha, outgoing);
      await this.saveState(config, sent);
    }
    this.data.files.forEach(({ source }) => source.synced());

    return {
      cancelled: false,
      received: this.summary(plans, 'received'),
      sent: push ? this.summary(plans, 'sent') : [],
      pushed: outgoing.length > 0,
    };
  }

  /** Compare un fichier des deux côtés ; `null` s'il est identique. */
  private async plan(
    config: GithubConfig,
    token: string,
    file: DataFile,
    remoteSha: string | undefined,
    baseSha: string | undefined,
  ): Promise<FilePlan | null> {
    const { source, path } = file;
    if (!source.unreadable && remoteSha) {
      if ((await blobSha(serialize(path, source.items()))) === remoteSha) {
        return null;
      }
    }
    const remote = remoteSha ? await this.items(config, token, path, remoteSha) : [];
    let base: Item[] | undefined;
    // Sans version commune fiable, rien n'est considéré comme supprimé : on additionne.
    if (baseSha && remoteSha && !source.missing && !source.unreadable) {
      base = baseSha === remoteSha ? remote : await this.items(config, token, path, baseSha);
    }
    return { file, remoteSha, remote, base, result: this.merge(file, remote, base) };
  }

  private merge(
    { path, source }: DataFile,
    remote: Item[],
    base: Item[] | undefined,
    choices?: Choices,
  ): MergeResult {
    const local = source.unreadable ? [] : (source.items() as Item[]);
    // Des pages toutes vierges valent une absence de documents, pas une modification.
    const clean = (items: Item[]) =>
      path === DOCUMENT_FILE && isBlank(items as unknown as Parameters<typeof isBlank>[0])
        ? []
        : items;
    if (!clean(local).length && !clean(remote).length) {
      return { items: local, received: 0, sent: 0, conflicts: [], deletions: [] };
    }
    return mergeItems(
      path,
      { base: base && clean(base), local: clean(local), remote: clean(remote) },
      choices,
    );
  }

  private summary(plans: FilePlan[], side: 'received' | 'sent'): string[] {
    return plans
      .filter((plan) => plan.result[side] > 0)
      .map((plan) => this.data.count(plan.file.path, plan.result[side]));
  }

  private async review(review: SyncReview): Promise<Choices | undefined> {
    // Chargé à la demande : cette fenêtre ne doit pas alourdir le démarrage.
    const { openSyncDialog } = await import('../../layout/sync-dialog/sync-dialog');
    return openSyncDialog(this.injector, review);
  }

  private async backup(): Promise<void> {
    try {
      await this.backups.create('sync');
    } catch (error) {
      const reason = error instanceof Error ? error.message : error;
      if (
        !confirm(
          `La copie de sauvegarde n'a pas pu être faite (${reason}). Synchroniser quand même ?`,
        )
      ) {
        throw new Error("Synchronisation arrêtée : rien n'a été modifié.");
      }
    }
  }

  private async commit(
    config: GithubConfig,
    token: string,
    head: string,
    baseTree: string,
    plans: FilePlan[],
  ): Promise<string> {
    const entries = await Promise.all(
      plans.map(async ({ file, result }) => {
        const blob = await this.api(config, token, 'git/blobs', 'POST', {
          content: serialize(file.path, result.items),
          encoding: 'utf-8',
        });
        return { path: file.path, mode: '100644', type: 'blob', sha: blob.sha };
      }),
    );
    const tree = await this.api(config, token, 'git/trees', 'POST', {
      base_tree: baseTree,
      tree: entries,
    });
    const commit = await this.api(config, token, 'git/commits', 'POST', {
      message: 'Synchronisation du projet',
      tree: tree.sha,
      parents: [head],
    });
    try {
      await this.api(config, token, `git/refs/heads/${config.branch}`, 'PATCH', {
        sha: commit.sha,
        force: false,
      });
    } catch (error) {
      if (error instanceof GithubError && error.status === 422) {
        throw new Error(
          "Un autre appareil vient d'envoyer ses changements. Relancez la synchronisation pour les réunir.",
        );
      }
      throw error;
    }
    return commit.sha;
  }

  private async baseTree(
    config: GithubConfig,
    token: string,
  ): Promise<Map<string, string> | undefined> {
    const state = await this.readState();
    if (
      !state?.commit ||
      state.owner !== config.owner ||
      state.repo !== config.repo ||
      state.branch !== config.branch
    ) {
      return undefined;
    }
    try {
      return await this.tree(config, token, state.commit);
    } catch (error) {
      // Historique réécrit : on n'a plus de version commune.
      if (error instanceof GithubError && (error.status === 404 || error.status === 422)) {
        return undefined;
      }
      throw error;
    }
  }

  private async readState(): Promise<SyncState | undefined> {
    try {
      return JSON.parse((await this.storage.read(SYNC_STATE_FILE)) ?? 'null') ?? undefined;
    } catch {
      return undefined;
    }
  }

  private async saveState(config: GithubConfig, commit: string): Promise<void> {
    const state: SyncState = { ...config, commit, date: new Date().toISOString() };
    await this.storage.write(SYNC_STATE_FILE, JSON.stringify(state, null, 2));
  }

  /** Fichiers à la racine d'un commit : chemin → empreinte. */
  private async tree(
    config: GithubConfig,
    token: string,
    commit: string,
  ): Promise<Map<string, string>> {
    const { tree } = await this.api(config, token, `git/trees/${commit}`);
    return new Map(
      (tree as { path: string; type: string; sha: string }[])
        .filter((entry) => entry.type === 'blob')
        .map((entry) => [entry.path, entry.sha]),
    );
  }

  private async items(
    config: GithubConfig,
    token: string,
    path: string,
    sha: string,
  ): Promise<Item[]> {
    // « raw » : le fichier tel quel, sans limite à 1 Mo.
    const response = await this.request(config, token, `git/blobs/${sha}`, {
      accept: 'application/vnd.github.raw+json',
    });
    const text = await response.text();
    try {
      // Un ancien fichier vide ne contient simplement rien.
      return text.trim() ? parseItems(path, text) : [];
    } catch {
      throw new Error(`${path} est illisible dans la sauvegarde : rien n'a été modifié ici.`);
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async api(
    config: GithubConfig,
    token: string,
    path: string,
    method = 'GET',
    body?: unknown,
  ): Promise<any> {
    return (await this.request(config, token, path, { method, body })).json();
  }

  private async request(
    { owner, repo }: GithubConfig,
    token: string,
    path: string,
    options: { method?: string; body?: unknown; accept?: string },
  ): Promise<Response> {
    const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/${path}`, {
      method: options.method ?? 'GET',
      // La branche change à chaque envoi : une réponse en cache ferait comparer à un état dépassé.
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: options.accept ?? 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    if (!response.ok) {
      throw new GithubError(response.status, await response.text());
    }
    return response;
  }
}

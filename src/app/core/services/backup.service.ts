import { effect, inject, Injectable, signal, untracked } from '@angular/core';

import { DOCUMENT_FILE, isBlank } from './document.service';
import { parseItems, ProjectDataService } from './project-data.service';
import { StorageService } from './storage.service';

export const BACKUP_DIR = 'sauvegardes';

export const MAX_BACKUPS = 10;

const INFO_FILE = 'infos.json';

/** Seuls les dossiers nommés ainsi sont des copies : on ne touche à rien d'autre. */
const NAME = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/;

export type BackupReason = 'open' | 'sync' | 'restore' | 'manual';

export interface Backup {
  /** Nom du dossier de la copie. */
  name: string;
  date: string;
  reason: BackupReason;
  size: number;
  /** Nombre d'éléments par fichier ; `null` si le fichier était illisible. */
  counts: Record<string, number | null>;
  /** Empreinte de chaque fichier, pour ne pas refaire une copie identique. */
  hashes: Record<string, string>;
  /** Les documents étaient vides ou illisibles. */
  noDocuments: boolean;
}

async function sha(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Copies des fichiers de données dans le dossier `sauvegardes` du projet : à son ouverture, avant
 * une synchronisation ou une restauration qui change des données, ou à la demande.
 */
@Injectable({ providedIn: 'root' })
export class BackupService {
  private readonly storage = inject(StorageService);

  private readonly data = inject(ProjectDataService);

  private readonly state = signal<Backup[]>([]);

  /** Copies du projet ouvert, la plus récente d'abord. */
  readonly backups = this.state.asReadonly();

  readonly busy = signal(false);

  readonly error = signal<string | null>(null);

  private queue: Promise<unknown> = Promise.resolve();

  constructor() {
    effect(() => {
      if (this.storage.projectOpened() > 0) {
        untracked(() => {
          this.state.set([]);
          this.create('open').catch(() => undefined);
        });
      }
    });
  }

  /** Copie les fichiers tels qu'ils sont. Renvoie `false` si rien n'a changé depuis la dernière. */
  create(reason: BackupReason): Promise<boolean> {
    return this.enqueue(async () => {
      const root = this.storage.getRoot();
      if (!root) {
        throw new Error('Aucun projet ouvert.');
      }
      if (reason !== 'open') {
        await this.data.ready();
      }
      const list = await this.list();
      const files = await this.readProject();
      const hashes: Record<string, string> = {};
      const counts: Backup['counts'] = {};
      let size = 0;
      let noDocuments = true;
      for (const [path, text] of files) {
        hashes[path] = await sha(text);
        size += new Blob([text]).size;
        try {
          const items = parseItems(path, text);
          counts[path] = items.length;
          if (path === DOCUMENT_FILE) {
            noDocuments = isBlank(items as unknown as Parameters<typeof isBlank>[0]);
          }
        } catch {
          counts[path] = null;
        }
      }

      const last = list[0];
      if (!files.size || (last && JSON.stringify(last.hashes) === JSON.stringify(hashes))) {
        this.state.set(list);
        return false;
      }

      const date = new Date().toISOString();
      const name = date.replace(/[:.]/g, '-');
      const backup: Backup = { name, date, reason, size, counts, hashes, noDocuments };
      for (const [path, text] of files) {
        await this.storage.write(`${BACKUP_DIR}/${name}/${path}`, text, root);
      }
      // Écrit en dernier : une copie interrompue n'a pas ce fichier et n'est jamais proposée.
      await this.storage.write(
        `${BACKUP_DIR}/${name}/${INFO_FILE}`,
        JSON.stringify(backup, null, 2),
        root,
      );
      this.state.set(await this.prune([backup, ...list]));
      return true;
    });
  }

  /** Contenu d'un fichier de la copie ; `null` s'il n'y est pas. */
  async read(backup: Backup, path: string): Promise<string | null> {
    return path in backup.counts
      ? ((await this.storage.read(`${BACKUP_DIR}/${backup.name}/${path}`)) ?? null)
      : null;
  }

  /** Remet les fichiers choisis comme dans la copie, après avoir copié l'état actuel. */
  async restore(backup: Backup, paths: string[]): Promise<void> {
    // Tout est lu et vérifié avant de modifier quoi que ce soit, et avant que la copie d'état
    // actuel puisse faire supprimer celle-ci.
    const contents: { path: string; items: unknown[] }[] = [];
    for (const path of paths) {
      const text = await this.read(backup, path);
      if (text !== null) {
        contents.push({ path, items: parseItems(path, text) });
      }
    }
    await this.create('restore');
    await this.data.restore(contents);
  }

  private async readProject(): Promise<Map<string, string>> {
    const files = new Map<string, string>();
    for (const { path } of this.data.files) {
      try {
        files.set(path, (await this.storage.read(path)) ?? '');
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'NotFoundError')) {
          throw error;
        }
      }
    }
    return files;
  }

  private async list(): Promise<Backup[]> {
    const backups: Backup[] = [];
    for (const name of await this.storage.directories(BACKUP_DIR)) {
      if (!NAME.test(name)) {
        continue;
      }
      try {
        const info = await this.storage.read(`${BACKUP_DIR}/${name}/${INFO_FILE}`);
        backups.push({ ...JSON.parse(info ?? ''), name });
      } catch {
        // Copie interrompue : ignorée.
      }
    }
    return backups.sort((a, b) => b.name.localeCompare(a.name));
  }

  /** Garde les copies les plus récentes, et toujours la dernière qui contient des documents. */
  private async prune(list: Backup[]): Promise<Backup[]> {
    const kept = list.slice(0, MAX_BACKUPS);
    const lastGood = list.find((backup) => !backup.noDocuments);
    if (lastGood && !kept.includes(lastGood)) {
      kept[MAX_BACKUPS - 1] = lastGood;
    }
    for (const backup of list) {
      if (!kept.includes(backup)) {
        try {
          await this.storage.removeDirectory(`${BACKUP_DIR}/${backup.name}`);
        } catch {
          // La nouvelle copie est faite ; l'ancienne sera supprimée la prochaine fois.
        }
      }
    }
    return kept;
  }

  private enqueue<T>(action: () => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      this.busy.set(true);
      try {
        const result = await action();
        this.error.set(null);
        return result;
      } catch (error) {
        this.error.set(
          `La copie n'a pas pu être faite : ${error instanceof Error ? error.message : error}`,
        );
        throw error;
      } finally {
        this.busy.set(false);
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}

import { signal } from '@angular/core';

import { StorageService } from './storage.service';

/**
 * Liste d'éléments persistée dans un fichier JSON du projet ouvert.
 *
 * - les écritures sont chaînées : chacune enregistre l'état le plus récent, sans en perdre ;
 * - un fichier illisible n'est jamais écrasé tant qu'il n'a pas été rechargé correctement ;
 * - un fichier absent est simplement créé à la première écriture.
 */
export class JsonFileStore<T> {
  private readonly state = signal<T[]>([]);

  readonly items = this.state.asReadonly();

  /** Message d'erreur de la dernière lecture / écriture (null si tout va bien). */
  readonly error = signal<string | null>(null);

  /** Vrai tant qu'une écriture est en cours. */
  readonly saving = signal(false);

  private writeQueue: Promise<void> = Promise.resolve();

  /** Le fichier existe mais n'a pas pu être lu : la liste en mémoire ne le reflète pas. */
  get unreadable(): boolean {
    return this.writeBlocked;
  }

  private writeBlocked = false;

  /** Le fichier était absent ou vide à l'ouverture : ce qui y manque n'a pas été supprimé. */
  get missing(): boolean {
    return this.wasMissing;
  }

  private wasMissing = false;

  private loading: Promise<void> = Promise.resolve();

  constructor(
    private readonly storage: StorageService,
    private readonly file: string,
  ) {}

  /** Modifie le contenu puis l'écrit dans le fichier. */
  update(change: (items: T[]) => T[]): Promise<void> {
    this.state.update(change);
    return this.save();
  }

  /** Remplace le contenu puis l'écrit dans le fichier. */
  replace(items: T[]): Promise<void> {
    this.state.set(items);
    return this.save();
  }

  /**
   * Remplace le contenu par celui d'une sauvegarde, puis l'écrit dans le fichier. Si le fichier en
   * place est illisible, une copie en est gardée avant de le remplacer.
   */
  async restore(items: T[]): Promise<void> {
    if (this.writeBlocked) {
      const raw = await this.storage.read(this.file);
      if (raw) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        await this.storage.write(`${this.file.replace(/\.json$/, '')}.abime-${stamp}.json`, raw);
      }
      this.writeBlocked = false;
    }
    this.wasMissing = false;
    await this.replace(items);
  }

  /** Ce contenu vient d'être comparé à GitHub : ce qui y manquera ensuite aura été supprimé. */
  synced() {
    this.wasMissing = false;
  }

  /** Attend la fin du chargement et des écritures en cours. */
  async ready(): Promise<void> {
    await this.loading;
    await this.writeQueue;
  }

  load(): Promise<void> {
    this.loading = this.read();
    return this.loading;
  }

  private async read() {
    try {
      const content = await this.storage.read(this.file);

      if (content === undefined) {
        return;
      }
      this.wasMissing = !content.trim();
      // Un fichier vide ne doit pas laisser en place la liste du projet précédent.
      this.state.set(this.wasMissing ? [] : JSON.parse(content));
      this.writeBlocked = false;
      this.error.set(null);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') {
        // Pas encore de fichier dans ce dossier : il sera créé à la première écriture.
        this.state.set([]);
        this.writeBlocked = false;
        this.wasMissing = true;
        return;
      }

      this.writeBlocked = true;
      this.error.set(
        `${this.file} est illisible : aucune écriture ne sera faite tant que le fichier est invalide.`,
      );
    }
  }

  private save(): Promise<void> {
    if (this.writeBlocked) {
      return Promise.resolve();
    }

    this.saving.set(true);
    this.writeQueue = this.writeQueue.then(async () => {
      try {
        if (!this.storage.isOpen()) {
          throw new Error('Aucun projet ouvert : les modifications ne sont pas enregistrées.');
        }

        await this.storage.write(this.file, JSON.stringify(this.state(), null, 2));
        this.error.set(null);
      } catch (error) {
        this.error.set(
          error instanceof Error ? error.message : `Impossible d'écrire le fichier ${this.file}.`,
        );
      } finally {
        this.saving.set(false);
      }
    });

    return this.writeQueue;
  }
}

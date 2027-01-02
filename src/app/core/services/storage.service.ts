import { Injectable, computed, inject, signal } from '@angular/core';
import { PopupService } from './popup/popup';
import { RecentProject, RecentProjectService } from './recent-project.service';

/** Autorisations d'accès à un dossier, absentes des types TypeScript (Chrome et Edge seulement). */
type WithPermission = FileSystemDirectoryHandle & {
  queryPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
};

@Injectable({
  providedIn: 'root',
})
export class StorageService {
  private modal = inject(PopupService);

  private readonly recentProject = inject(RecentProjectService);

  private readonly rootState = signal<FileSystemDirectoryHandle | undefined>(undefined);
  readonly root = this.rootState.asReadonly();

  /**
   * Compteur incrémenté à chaque ouverture de projet.
   * Permet aux composants d'écouter les changements et de se réactualiser.
   */
  private readonly projectOpenedCount = signal<number>(0);
  readonly projectOpened = this.projectOpenedCount.asReadonly();

  readonly isOpen = computed(() => this.rootState() !== undefined);

  private readonly recentState = signal<RecentProject | null>(null);

  /** Dernier projet ouvert sur cet appareil, s'il est connu. */
  readonly recent = this.recentState.asReadonly();

  private readonly reopenErrorState = signal<string | null>(null);

  /** Raison pour laquelle le dernier projet n'a pas pu être rouvert. */
  readonly reopenError = this.reopenErrorState.asReadonly();

  private starting?: Promise<void>;

  async openProject(): Promise<void> {
    const directory =
      'showDirectoryPicker' in window
        ? await window.showDirectoryPicker({ mode: 'readwrite' })
        : await navigator.storage.getDirectory();
    this.setProject(directory);
  }

  /** Au démarrage : rouvre le dernier projet si le navigateur l'autorise sans rien demander. */
  start(): Promise<void> {
    this.starting ??= this.restoreRecent();
    return this.starting;
  }

  /** Une fois le démarrage fini, propose d'ouvrir un projet s'il n'y en a pas. */
  async requireProject(): Promise<void> {
    await this.start();
    if (!this.getRoot()) {
      this.modal.openPopup();
    }
  }

  /** Rouvre le dernier projet ; à appeler sur un clic, car le navigateur peut demander l'accès. */
  async reopen(): Promise<void> {
    this.reopenErrorState.set(null);
    const handle: WithPermission | undefined = this.recentState()?.handle;
    if (handle?.requestPermission) {
      const permission = await handle.requestPermission({ mode: 'readwrite' });
      if (permission !== 'granted') {
        this.reopenErrorState.set('Le navigateur n’a pas donné l’accès à ce dossier.');
        throw new Error('Accès refusé');
      }
    }
    await this.openRecent();
  }

  private async restoreRecent(): Promise<void> {
    const recent = await this.recentProject.get();
    // Un projet a pu être ouvert à la main entre-temps.
    if (!recent || this.getRoot()) {
      return;
    }
    this.recentState.set(recent);
    try {
      const handle: WithPermission | undefined = recent.handle;
      if (
        !handle?.queryPermission ||
        (await handle.queryPermission({ mode: 'readwrite' })) === 'granted'
      ) {
        await this.openRecent();
      }
    } catch {
      // La fenêtre proposera de le reprendre ou d'en choisir un autre.
    }
  }

  private async openRecent(): Promise<void> {
    const directory = this.recentState()?.handle ?? (await navigator.storage.getDirectory());
    try {
      // Un dossier supprimé garde son autorisation : on vérifie qu'il est encore là.
      await (directory as unknown as { keys(): AsyncIterator<string> }).keys().next();
    } catch (error) {
      this.reopenErrorState.set(
        error instanceof DOMException && error.name === 'NotFoundError'
          ? 'Ce dossier est introuvable : il a été déplacé, renommé ou supprimé.'
          : 'Ce dossier n’a pas pu être lu.',
      );
      throw error;
    }
    // Un projet ouvert à la main entre-temps est prioritaire.
    if (!this.getRoot()) {
      this.setProject(directory);
    }
  }

  private setProject(directory: FileSystemDirectoryHandle) {
    this.reopenErrorState.set(null);
    this.rootState.set(directory);
    this.projectOpenedCount.update((count) => count + 1);
    // Sur tablette, le stockage du navigateur n'a pas de nom de dossier.
    const picked = 'showDirectoryPicker' in window;
    void this.recentProject.save({
      name: directory.name || 'Mon projet',
      date: new Date().toISOString(),
      ...(picked ? { handle: directory } : {}),
    });
  }

  getRoot(): FileSystemDirectoryHandle | undefined {
    const root = this.rootState();
    return root;
  }

  /** Écrit dans le projet ouvert, ou dans `root` si l'écriture concerne un projet précis. */
  async write(path: string, content: string, root = this.getRoot()): Promise<void> {
    if (!root) {
      return;
    }
    const { directory, name } = await this.resolve(root, path, true);
    const handle = await directory.getFileHandle(name, { create: true });

    const writer = await handle.createWritable();

    try {
      await writer.write(content);
    } catch (error) {
      // Fermer validerait un fichier vide ou partiel : on abandonne, l'ancien contenu reste en place.
      await writer.abort().catch(() => undefined);
      throw error;
    }
    await writer.close();
  }

  async read(path: string): Promise<string | undefined> {
    const root = this.getRoot();
    if (!root) {
      void this.requireProject();
      return;
    }
    const { directory, name } = await this.resolve(root, path);
    const handle = await directory.getFileHandle(name);

    const file = await handle.getFile();
    return file.text();
  }

  /** Noms des sous-dossiers de `path` (aucun s'il n'existe pas). */
  async directories(path: string): Promise<string[]> {
    const root = this.getRoot();
    if (!root) {
      return [];
    }
    const names: string[] = [];
    try {
      const directory = await root.getDirectoryHandle(path);
      // `entries` manque encore aux types TypeScript de certains environnements.
      const entries = (
        directory as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }
      ).entries();
      for await (const [name, handle] of entries) {
        if (handle.kind === 'directory') {
          names.push(name);
        }
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'NotFoundError')) {
        throw error;
      }
    }
    return names;
  }

  async removeDirectory(path: string): Promise<void> {
    const root = this.getRoot();
    if (root) {
      const { directory, name } = await this.resolve(root, path);
      await directory.removeEntry(name, { recursive: true });
    }
  }

  /** Dossier et nom désignés par un chemin comme `sauvegardes/lundi/tasks.json`. */
  private async resolve(root: FileSystemDirectoryHandle, path: string, create = false) {
    const parts = path.split('/');
    const name = parts.pop()!;
    let directory = root;
    for (const part of parts) {
      directory = await directory.getDirectoryHandle(part, { create });
    }
    return { directory, name };
  }
}

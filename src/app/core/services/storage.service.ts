import { Injectable, computed, inject, signal } from '@angular/core';
import { PopupService } from './popup/popup';

@Injectable({
  providedIn: 'root',
})
export class StorageService {
  private modal = inject(PopupService);
  private readonly rootState = signal<FileSystemDirectoryHandle | undefined>(undefined);
  readonly root = this.rootState.asReadonly();

  /**
   * Compteur incrémenté à chaque ouverture de projet.
   * Permet aux composants d'écouter les changements et de se réactualiser.
   */
  private readonly projectOpenedCount = signal<number>(0);
  readonly projectOpened = this.projectOpenedCount.asReadonly();

  readonly isOpen = computed(() => this.rootState() !== undefined);

  async openProject(): Promise<void> {
    const directory =
      'showDirectoryPicker' in window
        ? await window.showDirectoryPicker({ mode: 'readwrite' })
        : await navigator.storage.getDirectory();
    this.rootState.set(directory);
    this.projectOpenedCount.update((count) => count + 1);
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
      if (!this.modal.isOpen()) {
        this.modal.openPopup();
      }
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

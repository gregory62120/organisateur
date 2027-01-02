import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';

import { SubBoard } from '../models/sub-board';
import { JsonFileStore } from './json-file-store';
import { StorageService } from './storage.service';

export const SUB_BOARDS_FILE = 'sub-kanbans.json';

/** Sous-kanbans du projet, et celui qui est affiché. */
@Injectable({
  providedIn: 'root',
})
export class SubBoardService {
  private storage = inject(StorageService);

  private store = new JsonFileStore<SubBoard>(this.storage, SUB_BOARDS_FILE);

  readonly boards = this.store.items;

  /** Message d'erreur de la dernière lecture / écriture de sub-kanbans.json (null si tout va bien). */
  readonly error = this.store.error;

  readonly saving = this.store.saving;

  private readonly activeId = signal<string | null>(null);

  /** Sous-kanban affiché ; absent pour le kanban principal. */
  readonly active = computed(() => this.boards().find((board) => board.id === this.activeId()));

  constructor() {
    effect(() => {
      if (this.storage.projectOpened() > 0) {
        untracked(() => this.store.load());
      }
    });
  }

  show(id: string | null) {
    this.activeId.set(id);
  }

  /** Ajoute le sous-kanban, ou le remplace s'il existe déjà. */
  save(board: SubBoard) {
    return this.store.update((list) =>
      list.some((b) => b.id === board.id)
        ? list.map((b) => (b.id === board.id ? board : b))
        : [...list, board],
    );
  }

  /** Supprime le sous-kanban ; ses tâches ne sont pas touchées. */
  delete(id: string) {
    return this.store.update((list) => list.filter((b) => b.id !== id));
  }

  /** Remplace tous les sous-kanbans (synchronisation entrante). */
  replaceAll(boards: SubBoard[]) {
    return this.store.replace(boards);
  }
}

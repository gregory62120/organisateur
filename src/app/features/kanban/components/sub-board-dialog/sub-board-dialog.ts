import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  CdkDrag,
  CdkDragDrop,
  CdkDragHandle,
  CdkDropList,
  moveItemInArray,
} from '@angular/cdk/drag-drop';
import { Component, computed, inject, signal } from '@angular/core';

import { SUB_BOARD_COLORS, SubBoard, SubBoardColumn } from '../../../../core/models/sub-board';
import { STATUS_COLORS, STATUS_LABELS, STATUSES } from '../../../../core/models/task-labels';
import { uniqueTags } from '../../../../core/models/task-state';
import { SubBoardService } from '../../../../core/services/sub-board.service';
import { TaskService } from '../../../../core/services/task.service';

export interface SubBoardDialogData {
  board: SubBoard;
  isNew: boolean;
}

/** Création et configuration d'un sous-kanban : nom, couleur, étiquettes et colonnes. */
@Component({
  selector: 'app-sub-board-dialog',
  standalone: true,
  imports: [CdkDropList, CdkDrag, CdkDragHandle],
  templateUrl: './sub-board-dialog.html',
  // Même mise en page que les autres fenêtres, complétée par les styles propres à celle-ci.
  styleUrls: ['../task-dialog/task-dialog.scss', './sub-board-dialog.scss'],
})
export class SubBoardDialogComponent {
  private readonly dialogRef = inject<DialogRef<unknown>>(DialogRef);

  private readonly service = inject(SubBoardService);

  private readonly tasks = inject(TaskService);

  readonly data = inject<SubBoardDialogData>(DIALOG_DATA);

  readonly colors = SUB_BOARD_COLORS;

  readonly statuses = STATUSES;

  readonly statusLabels = STATUS_LABELS;

  readonly statusColors = STATUS_COLORS;

  readonly name = signal(this.data.board.name);

  readonly color = signal(this.data.board.color);

  readonly tags = signal([...this.data.board.tags]);

  readonly newTag = signal('');

  readonly columns = signal<SubBoardColumn[]>(this.data.board.columns.map((c) => ({ ...c })));

  /** Étiquettes déjà utilisées dans les tâches et pas encore choisies. */
  readonly suggestions = computed(() =>
    uniqueTags(this.tasks.tasksSignal()).filter((tag) => !this.tags().includes(tag)),
  );

  /** Étiquettes choisies, y compris celle en cours de saisie. */
  private readonly allTags = computed(() => {
    const pending = this.newTag().trim();
    return pending && !this.tags().includes(pending) ? [...this.tags(), pending] : this.tags();
  });

  /** Ce qui manque pour enregistrer (null si tout est rempli). */
  readonly missing = computed(() => {
    if (!this.name().trim()) {
      return 'Donnez un nom au sous-kanban.';
    }
    if (!this.allTags().length) {
      return 'Choisissez au moins une étiquette.';
    }
    return this.columns().some((c) => !c.name.trim()) ? 'Donnez un nom à chaque colonne.' : null;
  });

  addTag() {
    this.tags.set(this.allTags());
    this.newTag.set('');
  }

  removeTag(tag: string) {
    this.tags.update((tags) => tags.filter((t) => t !== tag));
  }

  addColumn() {
    const status = this.columns().at(-1)?.status ?? 'TODO';
    this.columns.update((list) => [...list, { id: crypto.randomUUID(), name: '', status }]);
  }

  updateColumn(id: string, change: Partial<SubBoardColumn>) {
    this.columns.update((list) => list.map((c) => (c.id === id ? { ...c, ...change } : c)));
  }

  removeColumn(id: string) {
    this.columns.update((list) => list.filter((c) => c.id !== id));
  }

  reorder(event: CdkDragDrop<unknown>) {
    this.columns.update((list) => {
      const next = [...list];
      moveItemInArray(next, event.previousIndex, event.currentIndex);
      return next;
    });
  }

  save() {
    if (this.missing()) {
      return;
    }
    const board: SubBoard = {
      ...this.data.board,
      name: this.name().trim(),
      color: this.color(),
      tags: this.allTags(),
      columns: this.columns().map((c) => ({ ...c, name: c.name.trim() })),
    };
    void this.service.save(board);
    this.service.show(board.id);
    this.dialogRef.close();
  }

  remove() {
    if (
      confirm(
        `Supprimer le sous-kanban « ${this.data.board.name} » ? Ses tâches restent dans le kanban principal.`,
      )
    ) {
      void this.service.delete(this.data.board.id);
      this.service.show(null);
      this.dialogRef.close();
    }
  }

  close() {
    this.dialogRef.close();
  }
}

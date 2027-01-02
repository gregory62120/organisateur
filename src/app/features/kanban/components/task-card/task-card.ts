import { Component, computed, inject, input, output, signal } from '@angular/core';
import { TimeLogService } from '../../../../core/services/time-log.service';
import { Task } from '../../../../core/models/task.model';
import { TaskGroup } from '../../../../core/models/task-state';
import {
  avatarColor,
  formatDueDate,
  initials,
  isOverdue,
  PRIORITY_LABELS,
  STATUS_LABELS,
  tagTone,
} from '../../../../core/models/task-labels';

/** Où se trouve la tâche dans un sous-kanban. */
export interface TaskPlace {
  boardId: string;
  board: string;
  column: string;
  color: string;
}

@Component({
  selector: 'app-task-card',
  standalone: true,
  templateUrl: './task-card.html',
  styleUrl: './task-card.scss',
})
export class TaskCardComponent {
  private readonly timeLog = inject(TimeLogService);

  readonly task = input.required<Task>();

  /**
   * Groupe de la carte : hors du sprint, elle affiche son statut ;
   * archivée, seule la restauration est proposée.
   */
  readonly group = input<TaskGroup>('sprint');

  /** Emplacement dans les sous-kanbans, affiché sur la carte. */
  readonly places = input<TaskPlace[]>([]);

  /** Émis avec l'identifiant du sous-kanban à afficher. */
  readonly placeOpened = output<string>();

  readonly opened = output<void>();

  /** Demande de faire passer la tâche du sprint au groupe masqué, ou l'inverse. */
  readonly sprintToggled = output<void>();

  /** Demande d'archivage, ou de restauration pour une tâche archivée. */
  readonly archiveToggled = output<void>();

  readonly removed = output<void>();

  /** Émis avec l'identifiant de la sous-tâche cochée ou décochée. */
  readonly subtaskToggled = output<string>();

  /** Émis avec l'identifiant de la sous-tâche à éditer. */
  readonly subtaskOpened = output<string>();

  readonly subtasksOpen = signal(true);

  readonly statusLabel = computed(() => STATUS_LABELS[this.task().status]);

  readonly priorityLabel = computed(() => PRIORITY_LABELS[this.task().priority]);

  readonly dueLabel = computed(() => formatDueDate(this.task().dueDate));

  readonly overdue = computed(() => isOverdue(this.task()));

  readonly assigneeInitials = computed(() => initials(this.task().assignedTo));

  readonly checklistDone = computed(() => this.task().checklist.filter((c) => c.completed).length);

  readonly checklistProgress = computed(() => {
    const total = this.task().checklist.length;
    return total ? Math.round((this.checklistDone() / total) * 100) : 0;
  });

  /** Le chrono « Temps passé » tourne sur cette tâche. */
  readonly running = computed(() => this.timeLog.timer()?.taskId === this.task().id);

  /** Du temps a déjà été enregistré sur cette tâche : on propose alors de reprendre. */
  readonly hasTime = computed(() =>
    this.timeLog.logs().some((log) => log.taskId === this.task().id),
  );

  readonly avatarBg = computed(() => avatarColor(this.task().assignedTo));

  readonly tone = tagTone;

  readonly formatDate = formatDueDate;

  /** Les actions de la carte ne doivent pas ouvrir la tâche. */
  private act(event: Event, action: () => void) {
    event.stopPropagation();
    action();
  }

  startTimer(event: Event) {
    this.act(event, () => this.timeLog.start(this.task().id));
  }

  stopTimer(event: Event) {
    this.act(event, () => this.timeLog.stop());
  }

  cancelTimer(event: Event) {
    this.act(event, () => this.timeLog.cancel());
  }

  toggleSubtasks(event: Event) {
    this.act(event, () => this.subtasksOpen.update((open) => !open));
  }

  openPlace(event: Event, boardId: string) {
    this.act(event, () => this.placeOpened.emit(boardId));
  }

  openSubtask(event: Event, id: string) {
    this.act(event, () => this.subtaskOpened.emit(id));
  }

  toggleSubtask(event: Event, id: string) {
    this.act(event, () => this.subtaskToggled.emit(id));
  }

  toggleArchive(event: Event) {
    this.act(event, () => this.archiveToggled.emit());
  }

  toggleSprint(event: Event) {
    this.act(event, () => this.sprintToggled.emit());
  }

  delete(event: Event) {
    this.act(event, () => this.removed.emit());
  }
}

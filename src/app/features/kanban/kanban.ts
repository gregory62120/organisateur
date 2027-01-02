import { CdkDrag, CdkDragDrop, CdkDropList, CdkDropListGroup } from '@angular/cdk/drag-drop';
import { Component, computed, inject, signal } from '@angular/core';
import { columnFor, emptySubBoard, inSubBoard } from '../../core/models/sub-board';
import { Priority, Task, TaskStatus } from '../../core/models/task.model';
import {
  compareTasks,
  PRIORITIES,
  PRIORITY_LABELS,
  SORT_LABELS,
  SORTS,
  STATUS_LABELS,
  STATUSES,
  TaskSort,
} from '../../core/models/task-labels';
import {
  countByGroup,
  taskGroup,
  toggleArchived,
  toggleSprint,
  uniqueAssignees,
  uniqueTags,
} from '../../core/models/task-state';
import { StorageService } from '../../core/services/storage.service';
import { SubBoardService } from '../../core/services/sub-board.service';
import { TaskService } from '../../core/services/task.service';
import { CollapsibleSectionComponent } from '../../shared/collapsible-section/collapsible-section';
import { TaskCardComponent, TaskPlace } from './components/task-card/task-card';
import { TaskDialogService } from './services/task-dialog.service';

interface Column {
  /** Le statut pour le kanban principal, l'identifiant de la colonne pour un sous-kanban. */
  id: string;
  status: TaskStatus;
  name: string;
}

/** Couleur des colonnes : celle du statut principal auquel elles correspondent. */
const TONES: Record<TaskStatus, string> = {
  TODO: 'todo',
  IN_PROGRESS: 'progress',
  VALIDATION: 'review',
  DONE: 'done',
};

const MAIN_COLUMNS: Column[] = STATUSES.map((status) => ({
  id: status,
  status,
  name: STATUS_LABELS[status],
}));

@Component({
  selector: 'app-kanban',

  standalone: true,

  imports: [CdkDropList, CdkDrag, CdkDropListGroup, TaskCardComponent, CollapsibleSectionComponent],

  templateUrl: './kanban.html',
  styleUrl: './kanban.scss',
})
export class KanbanComponent {
  taskService = inject(TaskService);

  storage = inject(StorageService);

  private dialogs = inject(TaskDialogService);

  readonly subBoards = inject(SubBoardService);

  /** Sous-kanban affiché ; absent pour le kanban principal. */
  readonly board = this.subBoards.active;

  readonly columns = computed<Column[]>(() => this.board()?.columns ?? MAIN_COLUMNS);

  readonly tones = TONES;

  readonly statusLabels = STATUS_LABELS;

  readonly priorities = PRIORITIES;

  readonly priorityLabels = PRIORITY_LABELS;

  readonly search = signal('');

  readonly priorityFilter = signal<Priority | ''>('');

  readonly assigneeFilter = signal('');

  readonly tagFilter = signal('');

  readonly sort = signal<TaskSort>('manual');

  readonly sorts = SORTS;

  readonly sortLabels = SORT_LABELS;

  readonly projectName = computed(() => this.storage.root()?.name ?? '');

  readonly tags = computed(() => uniqueTags(this.taskService.tasksSignal()));

  /** Tâches du tableau affiché, filtres ignorés : toutes, ou celles du sous-kanban. */
  private readonly scope = computed(() => {
    const board = this.board();
    const tasks = this.taskService.tasksSignal();
    return board ? tasks.filter((t) => inSubBoard(board, t)) : tasks;
  });

  /** Onglets : nombre de tâches du sprint dans chaque tableau. */
  readonly tabs = computed(() => {
    const sprint = this.taskService.tasksSignal().filter((t) => taskGroup(t) === 'sprint');
    return {
      main: sprint.length,
      boards: this.subBoards.boards().map((board) => ({
        board,
        count: sprint.filter((t) => inSubBoard(board, t)).length,
      })),
    };
  });

  /** Dans le kanban principal : où se trouve chaque tâche dans les sous-kanbans. */
  readonly places = computed(() => {
    const places = new Map<string, TaskPlace[]>();
    if (this.board() || !this.subBoards.boards().length) {
      return places;
    }
    for (const task of this.taskService.tasksSignal()) {
      const list = this.subBoards
        .boards()
        .filter((board) => inSubBoard(board, task))
        .map((board) => ({
          boardId: board.id,
          board: board.name,
          column: columnFor(board, task).name,
          color: board.color,
        }));
      if (list.length) {
        places.set(task.id, list);
      }
    }
    return places;
  });

  readonly noPlaces: TaskPlace[] = [];

  readonly assignees = computed(() => uniqueAssignees(this.taskService.tasksSignal()));

  private readonly matching = computed(() => {
    const term = this.search().trim().toLowerCase();
    const priority = this.priorityFilter();
    const assignee = this.assigneeFilter();
    const tag = this.tagFilter();

    return this.scope().filter((t) => {
      const text = `${t.title} ${(t.tags ?? []).join(' ')}`.toLowerCase();
      return (
        (!term || text.includes(term)) &&
        (!priority || t.priority === priority) &&
        (!assignee || t.assignedTo === assignee) &&
        (!tag || (t.tags ?? []).includes(tag))
      );
    });
  });

  /** Tâches du sprint, réparties par colonne du tableau affiché. */
  readonly byColumn = computed(() => {
    const board = this.board();
    const groups: Record<string, Task[]> = Object.fromEntries(
      this.columns().map((column) => [column.id, []]),
    );
    for (const task of this.matching()) {
      if (taskGroup(task) === 'sprint') {
        groups[board ? columnFor(board, task).id : task.status]?.push(task);
      }
    }
    const compare = compareTasks(this.sort());
    if (compare) {
      for (const list of Object.values(groups)) {
        list.sort(compare);
      }
    }
    return groups;
  });

  /** Tâches hors sprint (masquées), triées par colonne puis selon le tri choisi. */
  readonly hiddenTasks = computed(() => {
    const compare = compareTasks(this.sort());
    return this.matching()
      .filter((t) => taskGroup(t) === 'hidden')
      .sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || (compare?.(a, b) ?? 0));
  });

  /** Tâches archivées, les plus récemment archivées en premier. */
  readonly archivedTasks = computed(() =>
    this.matching()
      .filter((t) => taskGroup(t) === 'archived')
      .sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? '')),
  );

  /** Totaux par groupe, filtres ignorés. */
  private readonly counts = computed(() => countByGroup(this.scope()));

  readonly hiddenCount = computed(() => this.counts().hidden);

  readonly archivedCount = computed(() => this.counts().archived);

  readonly hiddenOpen = signal(false);

  readonly archivedOpen = signal(false);

  readonly hasFilter = computed(
    () =>
      !!(
        this.search().trim() ||
        this.priorityFilter() ||
        this.assigneeFilter() ||
        this.tagFilter()
      ),
  );

  drop(event: CdkDragDrop<Task[]>, columnId: string) {
    const task = event.item.data as Task;
    const board = this.board();
    const column = this.columns().find((c) => c.id === columnId);
    if (!column) {
      return;
    }
    const sameColumn = columnId === (board ? columnFor(board, task).id : task.status);

    // Avec un tri actif, l'ordre dans une colonne est calculé : seul le changement de colonne compte.
    if (this.sort() !== 'manual' && sameColumn) {
      return;
    }
    // Une colonne peut accueillir un statut sans colonne à lui : y rester ne change pas le statut.
    const status = sameColumn ? task.status : column.status;

    // L'index du drop porte sur la liste filtrée : on le convertit en index dans la colonne complète.
    const visible = this.byColumn()[columnId].filter((t) => t.id !== task.id);
    const reference = visible[event.currentIndex];
    const full = this.taskService
      .tasksSignal()
      .filter((t) => t.status === status && t.id !== task.id);
    const position = reference ? full.indexOf(reference) : -1;
    const index = position === -1 ? full.length : position;

    if (board) {
      this.taskService.moveTo(task.id, status, index, { id: board.id, column: columnId });
    } else {
      this.taskService.moveTo(task.id, status, index);
    }
  }

  addTask(columnId?: string) {
    const task = this.taskService.createEmpty();
    const board = this.board();
    const column = this.columns().find((c) => c.id === columnId) ?? this.columns()[0];

    task.status = column.status;
    if (board) {
      // L'étiquette la fait apparaître dans ce sous-kanban.
      task.tags = [board.tags[0]];
      task.boardColumns = { [board.id]: column.id };
    }

    // La tâche n'est écrite dans tasks.json qu'à la validation du formulaire.
    this.open(task, true);
  }

  addSubBoard() {
    this.dialogs.openSubBoard(emptySubBoard(this.subBoards.boards().length), true);
  }

  configure() {
    const board = this.board();
    if (board) {
      this.dialogs.openSubBoard(board);
    }
  }

  resetFilters() {
    this.search.set('');
    this.priorityFilter.set('');
    this.assigneeFilter.set('');
    this.tagFilter.set('');
  }

  async openProject() {
    try {
      await this.storage.openProject();
    } catch {
      // Sélection de dossier annulée par l'utilisateur.
    }
  }

  open(task: Task, isNew = false) {
    this.dialogs.openTask(task, isNew);
  }

  openSubtask(task: Task, subtaskId: string) {
    this.dialogs.openSubtask(task, subtaskId);
  }

  toggleArchive(task: Task) {
    this.taskService.update(toggleArchived(task));
  }

  toggleSprint(task: Task) {
    this.taskService.update(toggleSprint(task));
  }

  toggleSubtask(task: Task, id: string) {
    this.taskService.update({
      ...task,
      checklist: task.checklist.map((i) => (i.id === id ? { ...i, completed: !i.completed } : i)),
    });
  }

  remove(task: Task) {
    if (!confirm(`Supprimer la tâche « ${task.title} » ?`)) {
      return;
    }
    this.taskService.delete(task.id);
  }
}

import { STATUSES, STATUS_LABELS } from './task-labels';
import { Task, TaskStatus } from './task.model';

export interface SubBoardColumn {
  id: string;
  name: string;
  /** Statut du kanban principal auquel correspond la colonne. */
  status: TaskStatus;
}

/**
 * Sous-kanban : une vue des tâches portant une de ses étiquettes, avec ses propres colonnes.
 * Les tâches ne sont pas copiées : ce sont celles du kanban principal.
 */
export interface SubBoard {
  id: string;
  name: string;
  color: string;
  tags: string[];
  columns: SubBoardColumn[];
}

export const SUB_BOARD_COLORS = ['#8b5cf6', '#0e9fb3', '#ff9f1a', '#ef4452', '#19b36b', '#2f6bff'];

const normalize = (tag: string) => tag.trim().toLowerCase();

export function inSubBoard(board: SubBoard, task: Task): boolean {
  const tags = new Set(board.tags.map(normalize));
  return (task.tags ?? []).some((tag) => tags.has(normalize(tag)));
}

/**
 * Colonne où afficher la tâche. Son statut dans le kanban principal fait foi :
 * - la colonne choisie dans le sous-kanban, si elle correspond toujours à ce statut ;
 * - sinon la première colonne reliée à ce statut ;
 * - sinon (aucune colonne pour ce statut) la dernière colonne d'un statut précédent, à défaut la
 *   première : une tâche n'est jamais invisible.
 */
export function columnFor(board: SubBoard, task: Task): SubBoardColumn {
  const matching = board.columns.filter((column) => column.status === task.status);
  const chosen = task.boardColumns?.[board.id];
  const rank = STATUSES.indexOf(task.status);
  return (
    matching.find((column) => column.id === chosen) ??
    matching[0] ??
    board.columns.filter((column) => STATUSES.indexOf(column.status) < rank).at(-1) ??
    board.columns[0]
  );
}

/** Nouveau sous-kanban non enregistré, avec les mêmes colonnes que le principal. */
export function emptySubBoard(index: number): SubBoard {
  return {
    id: crypto.randomUUID(),
    name: '',
    color: SUB_BOARD_COLORS[index % SUB_BOARD_COLORS.length],
    tags: [],
    columns: STATUSES.map((status) => ({
      id: crypto.randomUUID(),
      name: STATUS_LABELS[status],
      status,
    })),
  };
}

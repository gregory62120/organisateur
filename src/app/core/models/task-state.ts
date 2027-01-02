import { Task } from './task.model';

/**
 * Où se trouve une tâche dans le Kanban et le Gantt :
 * - `sprint` : affichée dans le tableau principal ;
 * - `hidden` : sortie du sprint, dans la section « masquées » ;
 * - `archived` : dans la section « archivées » (prioritaire sur le reste).
 */
export type TaskGroup = 'sprint' | 'hidden' | 'archived';

export function taskGroup(task: Task): TaskGroup {
  if (task.archived) {
    return 'archived';
  }
  return task.showInKanban === false ? 'hidden' : 'sprint';
}

/** Fait passer une tâche du sprint au groupe masqué, ou l'inverse. */
export function toggleSprint(task: Task): Task {
  return { ...task, showInKanban: task.showInKanban === false };
}

/** Archive la tâche, ou la restaure si elle l'est déjà. */
export function toggleArchived(task: Task, now = new Date()): Task {
  return task.archived
    ? { ...task, archived: false, archivedAt: undefined }
    : { ...task, archived: true, archivedAt: now.toISOString() };
}

/** Nombre de tâches par groupe. */
export function countByGroup(tasks: Task[]): Record<TaskGroup, number> {
  const counts: Record<TaskGroup, number> = { sprint: 0, hidden: 0, archived: 0 };
  for (const task of tasks) {
    counts[taskGroup(task)]++;
  }
  return counts;
}

/** Responsables distincts, triés par ordre alphabétique. */
export function uniqueAssignees(tasks: Task[]): string[] {
  return [...new Set(tasks.map((t) => t.assignedTo?.trim()))]
    .filter((a): a is string => !!a)
    .sort((a, b) => a.localeCompare(b));
}

/** Étiquettes distinctes, triées par ordre alphabétique. */
export function uniqueTags(tasks: Task[]): string[] {
  return [...new Set(tasks.flatMap((t) => t.tags ?? []))].sort((a, b) => a.localeCompare(b));
}

/** Après un changement de statut, la colonne choisie auparavant dans les sous-kanbans ne vaut plus. */
export function forgetBoardColumns(previous: Task, next: Task): Task {
  return previous.status !== next.status && next.boardColumns
    ? { ...next, boardColumns: undefined }
    : next;
}

/**
 * Tient à jour la date de fin : posée quand la tâche passe à « Terminé », retirée quand elle en sort,
 * conservée sinon. `previous` est l'état avant la modification (absent pour une nouvelle tâche).
 */
export function trackCompletion(previous: Task | undefined, next: Task, now = new Date()): Task {
  return trackCompletionDate(previous, trackStart(previous, next, now), now);
}

/** Date la première prise en charge (passage à « En cours » ou plus loin), sans jamais l'écraser. */
function trackStart(previous: Task | undefined, next: Task, now: Date): Task {
  if (next.startedAt || next.status === 'TODO' || previous?.status === next.status) {
    return next;
  }
  return { ...next, startedAt: now.toISOString() };
}

function trackCompletionDate(previous: Task | undefined, next: Task, now: Date): Task {
  const wasDone = previous?.status === 'DONE';
  const isDone = next.status === 'DONE';
  if (isDone && !wasDone) {
    return { ...next, completedAt: now.toISOString() };
  }
  if (!isDone && wasDone) {
    return { ...next, completedAt: undefined };
  }
  return next;
}

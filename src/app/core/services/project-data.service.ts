import { inject, Injectable } from '@angular/core';

import { Item } from '../models/merge';
import { DOCUMENT_FILE, DocumentService } from './document.service';
import { EVENTS_FILE, EventService } from './event.service';
import { MUSIC_PLAN_FILE, MusicPlanService } from './music-plan.service';
import { MUSIC_FILE, MusicService } from './music.service';
import { SUB_BOARDS_FILE, SubBoardService } from './sub-board.service';
import { SUMMARIES_FILE, SummaryService } from './summary.service';
import { TASKS_FILE, TaskService } from './task.service';
import { TIMELOG_FILE, TimeLogService } from './time-log.service';
import { CONTRACT_FILE, TIMESHEET_FILE, TimesheetService } from './timesheet.service';

/** Liste enregistrée dans un fichier du projet. */
export interface DataSource {
  items(): unknown[];
  /** Attend la fin du chargement et des écritures en cours. */
  ready(): Promise<void>;
  /** Le fichier existe mais n'a pas pu être lu. */
  readonly unreadable: boolean;
  /** Le fichier était absent ou vide à l'ouverture : ce qui y manque n'a pas été supprimé. */
  readonly missing: boolean;
  /** Dernière erreur de lecture ou d'écriture. */
  error(): string | null;
  /** À appeler après une synchronisation réussie : `missing` ne s'applique plus. */
  synced(): void;
  /** Remplace le contenu et l'enregistre. */
  restore(items: unknown[]): Promise<void>;
}

export type DataGroup = 'documents' | 'tasks' | 'events' | 'hours' | 'others';

export const GROUP_LABELS: Record<DataGroup, string> = {
  documents: 'Documents',
  tasks: 'Tâches et sous-kanbans',
  events: 'Évènements',
  hours: 'Heures et temps passé',
  others: 'Musique et résumés',
};

export interface DataFile {
  path: string;
  group: DataGroup;
  icon: string;
  /** Nom d'un élément, au singulier et au pluriel. */
  one: string;
  many: string;
  source: DataSource;
}

/** Tous les fichiers de données du projet : ceux que l'on synchronise et que l'on copie. */
@Injectable({ providedIn: 'root' })
export class ProjectDataService {
  private readonly timesheet = inject(TimesheetService);

  readonly files: DataFile[] = [
    {
      path: TASKS_FILE,
      group: 'tasks',
      icon: 'task_alt',
      one: 'tâche',
      many: 'tâches',
      source: inject(TaskService).data as DataSource,
    },
    {
      path: DOCUMENT_FILE,
      group: 'documents',
      icon: 'description',
      one: 'page',
      many: 'pages',
      source: inject(DocumentService).data as DataSource,
    },
    {
      path: EVENTS_FILE,
      group: 'events',
      icon: 'event',
      one: 'évènement',
      many: 'évènements',
      source: inject(EventService).data as DataSource,
    },
    {
      path: MUSIC_FILE,
      group: 'others',
      icon: 'music_note',
      one: 'musique',
      many: 'musiques',
      source: inject(MusicService).data as DataSource,
    },
    {
      path: MUSIC_PLAN_FILE,
      group: 'others',
      icon: 'queue_music',
      one: 'musique planifiée',
      many: 'musiques planifiées',
      source: inject(MusicPlanService).data as DataSource,
    },
    {
      path: SUMMARIES_FILE,
      group: 'others',
      icon: 'summarize',
      one: 'résumé',
      many: 'résumés',
      source: inject(SummaryService).data as DataSource,
    },
    {
      path: SUB_BOARDS_FILE,
      group: 'tasks',
      icon: 'view_kanban',
      one: 'sous-kanban',
      many: 'sous-kanbans',
      source: inject(SubBoardService).data as DataSource,
    },
    {
      path: TIMESHEET_FILE,
      group: 'hours',
      icon: 'schedule',
      one: 'jour saisi',
      many: 'jours saisis',
      source: this.timesheet.data as DataSource,
    },
    {
      path: TIMELOG_FILE,
      group: 'hours',
      icon: 'hourglass_top',
      one: 'temps passé',
      many: 'temps passés',
      source: inject(TimeLogService).data as DataSource,
    },
    {
      path: CONTRACT_FILE,
      group: 'hours',
      icon: 'contract',
      one: 'durée contractuelle',
      many: 'durées contractuelles',
      source: this.timesheet.contractData as DataSource,
    },
  ];

  file(path: string): DataFile {
    return this.files.find((file) => file.path === path)!;
  }

  count(path: string, n: number): string {
    const file = this.file(path);
    return `${n} ${n > 1 ? file.many : file.one}`;
  }

  /** Remplace plusieurs fichiers d'un coup ; lève une erreur si l'un d'eux n'a pas pu être écrit. */
  async restore(changes: { path: string; items: unknown[] }[]): Promise<void> {
    const sources = changes.map(({ path }) => this.file(path).source);
    await Promise.all(changes.map(({ items }, i) => sources[i].restore(items)));
    const error = sources.map((source) => source.error()).find(Boolean);
    if (error) {
      throw new Error(error);
    }
  }

  /** Attend que tout soit chargé et écrit. */
  async ready(): Promise<void> {
    await Promise.all(this.files.map((file) => file.source.ready()));
  }
}

/** Texte enregistré pour un fichier ; document.json, volumineux, n'est pas indenté. */
export function serialize(path: string, items: unknown[]): string {
  return path === DOCUMENT_FILE ? JSON.stringify(items) : JSON.stringify(items, null, 2);
}

/** Lit une liste ; lève une erreur si le contenu n'en est pas une. */
export function parseItems(path: string, json: string): Item[] {
  let list: unknown = null;
  try {
    list = JSON.parse(json);
  } catch {
    // Traité ci-dessous comme tout autre contenu inattendu.
  }
  if (!Array.isArray(list) || list.some((item) => !item || typeof item !== 'object')) {
    throw new Error(`${path} est illisible.`);
  }
  return list;
}

import { Conflict, canonical, Item, Side } from './merge';
import { formatMoment } from './moment';
import { formatShortDate, PRIORITY_LABELS, STATUS_LABELS } from './task-labels';

/** Texte affiché pour un côté ; `mark` est la partie qui diffère. */
export interface Fragment {
  before: string;
  mark: string;
  after: string;
}

export interface Difference {
  label: string;
  local: Fragment;
  remote: Fragment;
}

const LABELS: Record<string, string> = {
  title: 'Titre',
  name: 'Nom',
  label: 'Étiquette',
  description: 'Description',
  content: 'Contenu',
  status: 'Statut',
  priority: 'Priorité',
  startDate: 'Début',
  dueDate: 'Échéance',
  date: 'Date',
  startTime: 'Heure de début',
  endTime: 'Heure de fin',
  assignedTo: 'Responsable',
  tags: 'Étiquettes',
  checklist: 'Sous-tâches',
  comments: 'Commentaires',
  attachments: 'Pièces jointes',
  columns: 'Colonnes',
  color: 'Couleur',
  archived: 'Archivée',
  showInKanban: 'Dans le sprint',
  estimateHours: 'Charge (h)',
  workStart: 'Planifiée du',
  workEnd: 'Planifiée au',
  minutes: 'Durée (min)',
  note: 'Note',
  amStart: 'Matin, début',
  amEnd: 'Matin, fin',
  pmStart: 'Après-midi, début',
  pmEnd: 'Après-midi, fin',
  breakMinutes: 'Pauses (min)',
  absence: 'Absence',
  parentId: 'Emplacement',
};

const IGNORED = new Set(['id', 'createdAt', 'updatedAt']);

const CONTEXT = 40;

const MAX_MARK = 160;

function toText(html: string): string {
  const spaced = html.replace(/<\/(p|h\d|li|div|td|th)>|<br\s*\/?>/g, '$& ');
  return (
    new DOMParser().parseFromString(spaced, 'text/html').body.textContent?.replace(/\s+/g, ' ') ??
    ''
  ).trim();
}

const plain = (text: string): Fragment => ({ before: '', mark: text, after: '' });

/** Deux extraits centrés sur ce qui diffère ; `null` si les textes sont identiques. */
export function excerpts(a: string, b: string): [Fragment, Fragment] | null {
  if (a === b) {
    return null;
  }
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && a[start] === b[start]) {
    start++;
  }
  let end = 0;
  while (end < max - start && a[a.length - 1 - end] === b[b.length - 1 - end]) {
    end++;
  }
  // Jusqu'aux espaces voisines, pour ne pas couper les mots.
  const space = (char: string | undefined) => char === undefined || /\s/.test(char);
  while (start > 0 && !space(a[start - 1]) && !(space(a[start]) && space(b[start]))) {
    start--;
  }
  const before = (text: string) => space(text[text.length - end - 1]);
  while (end > 0 && !space(a[a.length - end]) && !(before(a) && before(b))) {
    end--;
  }
  const cut = (text: string): Fragment => {
    const mark = text.slice(start, text.length - end);
    const from = Math.max(0, start - CONTEXT);
    const after = text.slice(text.length - end);
    return {
      before: (from > 0 ? '…' : '') + text.slice(from, start),
      mark: mark.length > MAX_MARK ? `${mark.slice(0, MAX_MARK)}…` : mark,
      after: after.slice(0, CONTEXT) + (after.length > CONTEXT ? '…' : ''),
    };
  };
  return [cut(a), cut(b)];
}

function format(key: string, value: unknown): string {
  if (value === undefined || value === null || value === '') {
    return '—';
  }
  if (key === 'status') {
    return STATUS_LABELS[value as keyof typeof STATUS_LABELS] ?? String(value);
  }
  if (key === 'priority') {
    return PRIORITY_LABELS[value as keyof typeof PRIORITY_LABELS] ?? String(value);
  }
  if (typeof value === 'boolean') {
    return value ? 'Oui' : 'Non';
  }
  if (typeof value === 'string' && /date|^work/i.test(key)) {
    return formatShortDate(value) || value;
  }
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v === 'string') && key !== 'attachments') {
      return value.join(', ') || '—';
    }
    const done = value.filter((v) => v?.completed).length;
    return key === 'checklist' ? `${done}/${value.length} faites` : `${value.length}`;
  }
  return typeof value === 'object' ? 'Modifié' : String(value);
}

/** Ce qui distingue les deux versions d'un élément, champ par champ. */
export function differences({ local, remote }: Conflict): Difference[] {
  if (!local || !remote) {
    return [];
  }
  const list: Difference[] = [];
  let others = 0;
  for (const key of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const [a, b] = [local[key], remote[key]];
    if (IGNORED.has(key) || canonical({ a }) === canonical({ a: b })) {
      continue;
    }
    const label = LABELS[key];
    if (!label) {
      others++;
    } else if (key === 'content' || key === 'description' || key === 'note') {
      const pair = excerpts(toText(String(a ?? '')), toText(String(b ?? '')));
      list.push({
        label,
        local: pair?.[0] ?? plain('Mise en forme ou images différentes'),
        remote: pair?.[1] ?? plain('Mise en forme ou images différentes'),
      });
    } else {
      list.push({ label, local: plain(format(key, a)), remote: plain(format(key, b)) });
    }
  }
  if (!list.length) {
    list.push({
      label: 'Autres réglages',
      local: plain(others > 1 ? `${others} différences` : 'Différents'),
      remote: plain(others > 1 ? `${others} différences` : 'Différents'),
    });
  }
  return list;
}

export function modifiedAt(conflict: Conflict, side: Side): string {
  return formatMoment(conflict[side]?.['updatedAt']);
}

/** Nom affiché d'un élément ; vide s'il n'en a pas. */
export function itemName({ local, remote }: Conflict): string {
  const item: Item = local ?? remote ?? {};
  const name = item['title'] || item['name'];
  return String(name || formatShortDate(item['date'] as string | undefined));
}

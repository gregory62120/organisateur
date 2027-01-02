import type { DocumentPage } from '../../features/tiptap/src/models/document-page.model';

export type Item = Record<string, unknown>;

export type Side = 'local' | 'remote';

/** Élément modifié des deux côtés : l'un des deux manque s'il y a été supprimé. */
export interface Conflict {
  /** Identifie le choix à faire. */
  id: string;
  path: string;
  base?: Item;
  local?: Item;
  remote?: Item;
  suggested: Side;
}

/** Disparition de la plupart des éléments d'un côté : accident probable, on demande. */
export interface MassDeletion {
  id: string;
  path: string;
  side: Side;
  count: number;
}

export interface MergeInput {
  /** Dernière version commune aux deux côtés ; absente si on ne la connaît pas. */
  base?: Item[];
  local: Item[];
  remote: Item[];
}

export interface MergeResult {
  items: Item[];
  /** Changements de GitHub repris ici. */
  received: number;
  /** Changements d'ici à envoyer. */
  sent: number;
  conflicts: Conflict[];
  deletions: MassDeletion[];
}

/** Choix de l'utilisateur, par identifiant : un côté pour un conflit, `delete` pour une disparition. */
export type Choices = Record<string, Side | 'delete'>;

/** JSON aux clés triées : deux objets égaux donnent le même texte quel que soit l'ordre des clés. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/** Retire ce que l'éditeur reformate à la simple ouverture d'une page. */
const normalizeHtml = (html: string) =>
  html
    .replace(/\s+target="[^"]*"/g, '')
    .replace(/<span>|<\/span>/g, '')
    .replace(/\s+/g, '');

/** Même contenu ? La date de modification seule ne compte pas comme un changement. */
function same(path: string, a: Item | undefined, b: Item | undefined): boolean {
  if (!a || !b) {
    return a === b;
  }
  const strip = (item: Item) => {
    const copy: Item = { ...item, updatedAt: undefined };
    if (path === 'document.json' && typeof item['content'] === 'string') {
      copy['content'] = normalizeHtml((item as unknown as DocumentPage).content);
    }
    return canonical(copy);
  };
  return strip(a) === strip(b);
}

/** Éléments par clé. Sans identifiant, ou en double, un élément garde sa propre clé : rien ne se perd. */
function index(path: string, items: Item[]): Map<string, Item> {
  const map = new Map<string, Item>();
  for (const item of items) {
    // contract.json n'a qu'un élément, sans identifiant.
    const key =
      path === 'contract.json' ? 'contrat' : String(item['id'] ?? item['date'] ?? canonical(item));
    let unique = key;
    for (let n = 2; map.has(unique); n++) {
      unique = `${key}~${n}`;
    }
    map.set(unique, item);
  }
  return map;
}

const time = (item?: Item) => Date.parse(String(item?.['updatedAt'] ?? '')) || 0;

/** Réunit les changements des deux côtés, élément par élément. */
export function mergeItems(path: string, input: MergeInput, choices: Choices = {}): MergeResult {
  const base = input.base && index(path, input.base);
  const local = index(path, input.local);
  const remote = index(path, input.remote);
  const result: MergeResult = { items: [], received: 0, sent: 0, conflicts: [], deletions: [] };

  for (const [side, items] of [
    ['local', local],
    ['remote', remote],
  ] as const) {
    const gone = [...(base?.keys() ?? [])].filter((key) => !items.has(key));
    const emptied = path === 'document.json' && !items.size && gone.length > 0;
    if (emptied || (gone.length >= 5 && gone.length > base!.size / 2)) {
      const id = `${path}!${side}`;
      result.deletions.push({ id, path, side, count: gone.length });
      if (choices[id] !== 'delete') {
        gone.forEach((key) => items.set(key, base!.get(key)!));
      }
    }
  }

  const merged = new Map<string, Item>();
  const keep = (key: string, item: Item | undefined) => item && merged.set(key, item);

  for (const key of new Set([...local.keys(), ...remote.keys()])) {
    const b = base?.get(key);
    const l = local.get(key);
    const r = remote.get(key);

    if (same(path, l, r)) {
      // Différence de mise en forme au plus : on garde le côté qui a bougé.
      const untouched = b ? canonical(r) === canonical(b) : time(l) > time(r);
      keep(key, untouched ? l : r);
    } else if (base ? same(path, l, b) : !l) {
      result.received++;
      keep(key, r);
    } else if (base ? same(path, r, b) : !r) {
      result.sent++;
      keep(key, l);
    } else {
      const id = `${path}#${key}`;
      // Entre une suppression et une modification, on propose de garder l'élément.
      const suggested: Side = !l || (r && time(r) > time(l)) ? 'remote' : 'local';
      result.conflicts.push({ id, path, base: b, local: l, remote: r, suggested });
      keep(key, (choices[id] ?? suggested) === 'local' ? l : r);
    }
  }
  // Supprimés des deux côtés, ou d'un seul alors que l'autre n'y a pas touché : déjà écartés.

  const common = [...(base?.keys() ?? [])].filter((key) => local.has(key) && remote.has(key));
  const wanted = new Set(common);
  const order = (items: Map<string, Item>) => [...items.keys()].filter((k) => wanted.has(k)).join();
  // L'ordre (cartes du Kanban) suit le côté qui l'a changé ; ici si les deux l'ont fait.
  const localFirst = !base || order(local) !== common.join();
  const [first, second] = localFirst ? [local, remote] : [remote, local];

  const keys = [...first.keys()].filter((key) => merged.has(key));
  const placed = new Set(keys);
  let previous: string | undefined;
  for (const key of second.keys()) {
    if (!merged.has(key)) {
      continue;
    }
    if (!placed.has(key)) {
      keys.splice(previous === undefined ? 0 : keys.indexOf(previous) + 1, 0, key);
      placed.add(key);
    }
    previous = key;
  }
  result.items = keys.map((key) => merged.get(key)!);
  return result;
}

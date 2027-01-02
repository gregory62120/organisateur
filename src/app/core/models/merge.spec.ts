import { Item, mergeItems } from './merge';
import { differences, excerpts } from './merge-labels';
import { formatMoment } from './moment';

const t = (id: string, title = id, extra: Item = {}): Item => ({ id, title, ...extra });
const ids = (items: Item[]) => items.map((item) => item['id']).join('');
const titles = (items: Item[]) => items.map((item) => item['title']).join(',');
const list = (keys: string) => [...keys].map((key) => t(key));

describe('mergeItems', () => {
  it('réunit les changements faits de chaque côté', () => {
    const result = mergeItems('tasks.json', {
      base: list('abcd'),
      local: [t('a', 'ici'), t('b'), t('c'), t('d'), t('x')],
      remote: [t('a'), t('b', 'distant'), t('d'), t('y')],
    });
    expect(titles(result.items).split(',').sort()).toEqual(['d', 'distant', 'ici', 'x', 'y']);
    expect(result).toMatchObject({ received: 3, sent: 2, conflicts: [], deletions: [] });
  });

  it('demande quoi garder quand les deux côtés ont changé le même élément', () => {
    const input = {
      base: [t('a')],
      local: [t('a', 'ici', { updatedAt: '2027-01-02T08:00:00Z' })],
      remote: [t('a', 'distant', { updatedAt: '2027-01-02T09:00:00Z' })],
    };
    const { conflicts, items } = mergeItems('tasks.json', input);
    expect(conflicts).toMatchObject([{ id: 'tasks.json#a', suggested: 'remote' }]);
    expect(titles(items)).toBe('distant');
    expect(titles(mergeItems('tasks.json', input, { 'tasks.json#a': 'local' }).items)).toBe('ici');
  });

  it('un élément supprimé d’un côté et modifié de l’autre est un conflit, et on propose de le garder', () => {
    const { conflicts } = mergeItems('tasks.json', {
      base: [t('a')],
      local: [],
      remote: [t('a', 'b')],
    });
    expect(conflicts).toMatchObject([{ suggested: 'remote', local: undefined }]);
  });

  it('sans version commune, additionne et ne supprime rien', () => {
    const result = mergeItems('tasks.json', { local: list('ab'), remote: list('bc') });
    expect(ids(result.items).split('').sort().join('')).toBe('abc');
    expect(result).toMatchObject({ received: 1, sent: 1, conflicts: [] });
  });

  it('ignore la date de modification et l’ordre des champs', () => {
    const { conflicts, items } = mergeItems('tasks.json', {
      base: [{ id: 'a', x: 1, y: 2, updatedAt: '1' }],
      local: [{ y: 2, x: 1, id: 'a', updatedAt: '2' }],
      remote: [{ id: 'a', x: 1, y: 3, updatedAt: '3' }],
    });
    expect(conflicts).toEqual([]);
    expect(items[0]['y']).toBe(3);
  });

  it('une page reformatée par l’éditeur n’est pas une modification', () => {
    const page = (content: string) => [{ id: 'a', content }];
    const { conflicts, items } = mergeItems('document.json', {
      base: page('<p><span><a href="x">A</a></span></p>'),
      local: page('<p><a target="_blank" href="x">A</a></p>'),
      remote: page('<p><span><a href="x">A</a></span> B</p>'),
    });
    expect(conflicts).toEqual([]);
    expect(items[0]['content']).toContain('B');
  });

  it('garde une simple espace ajoutée ici', () => {
    const page = (content: string) => [{ id: 'a', content }];
    const { items } = mergeItems('document.json', {
      base: page('<p>ab</p>'),
      local: page('<p>a b</p>'),
      remote: page('<p>ab</p>'),
    });
    expect(items[0]['content']).toBe('<p>a b</p>');
  });

  it('demande confirmation avant de supprimer presque tout, et garde par défaut', () => {
    const input = { base: list('abcdef'), local: list('a'), remote: list('abcdef') };
    const result = mergeItems('tasks.json', input);
    expect(ids(result.items)).toBe('abcdef');
    expect(result.deletions).toMatchObject([{ id: 'tasks.json!local', side: 'local', count: 5 }]);
    expect(ids(mergeItems('tasks.json', input, { 'tasks.json!local': 'delete' }).items)).toBe('a');
  });

  it('des documents vidés demandent confirmation même s’il y en a peu', () => {
    const input = { base: list('a'), local: list('a'), remote: [] };
    expect(mergeItems('document.json', input).deletions).toHaveLength(1);
    expect(mergeItems('tasks.json', input).deletions).toHaveLength(0);
  });

  it('suit l’ordre du côté qui a déplacé des cartes', () => {
    const base = list('abc');
    expect(
      ids(mergeItems('tasks.json', { base, local: list('cab'), remote: list('abxc') }).items),
    ).toBe('cabx');
    expect(
      ids(mergeItems('tasks.json', { base, local: list('aybc'), remote: list('cba') }).items),
    ).toBe('cbay');
  });

  it('ne perd pas les éléments en double ou sans identifiant', () => {
    const local = [t('a', '1'), t('a', '2'), { texte: 'libre' }];
    expect(mergeItems('tasks.json', { local, remote: [] }).items).toEqual(local);
  });

  it('la durée contractuelle reste un seul élément', () => {
    const { items, conflicts } = mergeItems('contract.json', {
      base: [{ minutes: [1] }],
      local: [{ minutes: [2] }],
      remote: [{ minutes: [3] }],
    });
    expect(items).toHaveLength(1);
    expect(conflicts).toHaveLength(1);
  });
});

describe('affichage des différences', () => {
  it('montre les champs qui diffèrent, en français', () => {
    const conflict = {
      id: 'x',
      path: 'tasks.json',
      suggested: 'local' as const,
      local: t('a', 'A', { status: 'VALIDATION', updatedAt: '1' }),
      remote: t('a', 'A', { status: 'DONE', updatedAt: '2' }),
    };
    const [difference, ...rest] = differences(conflict);
    expect(rest).toEqual([]);
    expect(difference.label).toBe('Statut');
    expect([difference.local.mark, difference.remote.mark]).toEqual(['En revue', 'Terminé']);
  });

  it('cadre l’extrait sur ce qui change', () => {
    const [a, b] = excerpts(`${'x'.repeat(99)} avec Hugo fin`, `${'x'.repeat(99)} fin`)!;
    expect(a.before.startsWith('…')).toBe(true);
    expect(a.mark.trim()).toBe('avec Hugo');
    expect(b.mark).toBe('');
  });

  it('ne coupe pas les mots', () => {
    const [a, b] = excerpts('budget avec Hugo avant lundi.', 'budget avant lundi. Salle B.')!;
    expect([a.before, a.mark]).toEqual(['budget ', 'avec Hugo avant lundi.']);
    expect(b.mark).toBe('avant lundi. Salle B.');
  });

  it('formate les moments', () => {
    const now = new Date(2027, 0, 2, 12);
    expect(formatMoment(new Date(2027, 0, 2, 9, 2), now)).toBe('Aujourd’hui, 09:02');
    expect(formatMoment(new Date(2027, 0, 1, 18, 31), now)).toBe('Hier, 18:31');
    expect(formatMoment(new Date(2026, 11, 30, 17, 20), now)).toBe('30 décembre 2026, 17:20');
    expect(formatMoment('x')).toBe('');
  });
});

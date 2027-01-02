import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Choices } from '../models/merge';
import { BackupService } from './backup.service';
import { DocumentService } from './document.service';
import { GithubSyncService, SYNC_STATE_FILE, SyncReview } from './github-sync.service';
import { StorageService } from './storage.service';
import { SubBoardService } from './sub-board.service';
import { TaskService } from './task.service';
import { memoryStorage, settle } from './testing-storage';

const full = JSON.stringify([{ id: 'a', parentId: null, title: 'A', content: '<p>A</p>' }]);

const tasks = (...titles: string[]) =>
  JSON.stringify(titles.map((title, i) => ({ id: `t${i}`, title })));

/** Dépôt git en mémoire, avec les mêmes empreintes que GitHub. */
class FakeRepo {
  blobs = new Map<string, string>();
  trees = new Map<string, Record<string, string>>();
  commits = new Map<string, string>();
  head = '';
  downloads = 0;
  broken: string | null = null;
  beforePatch?: () => Promise<void>;

  async blob(text: string): Promise<string> {
    const bytes = new TextEncoder().encode(text);
    const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
    const digest = await crypto.subtle.digest('SHA-1', new Uint8Array([...header, ...bytes]));
    const sha = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    this.blobs.set(sha, text);
    return sha;
  }

  /** Envoi fait depuis un autre appareil. */
  async push(files: Record<string, string>) {
    const tree = { ...this.trees.get(this.commits.get(this.head) ?? '') };
    for (const [path, text] of Object.entries(files)) {
      tree[path] = await this.blob(text);
    }
    this.head = this.commit(this.tree(tree));
  }

  file(path: string): string | undefined {
    return this.blobs.get(this.trees.get(this.commits.get(this.head)!)![path]);
  }

  fetch = async (url: string, options: RequestInit = {}): Promise<Response> => {
    const path = url.split('/git/')[1];
    const id = path.split('/').pop()!;
    const body = options.body ? JSON.parse(options.body as string) : null;
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
    if (options.method === 'POST') {
      if (path === 'blobs') {
        return json({ sha: await this.blob(body.content) });
      }
      if (path === 'trees') {
        const tree = { ...this.trees.get(body.base_tree) };
        body.tree.forEach((entry: { path: string; sha: string }) => (tree[entry.path] = entry.sha));
        return json({ sha: this.tree(tree) });
      }
      this.parents.set(this.commit(body.tree), body.parents[0]);
      return json({ sha: [...this.commits.keys()].pop() });
    }
    if (options.method === 'PATCH') {
      await this.beforePatch?.();
      if (this.parents.get(body.sha) !== this.head) {
        return json({ message: 'not a fast forward' }, 422);
      }
      this.head = body.sha;
      return json({});
    }
    if (path.startsWith('ref/')) {
      return json({ object: { sha: this.head } });
    }
    if (path.startsWith('blobs/')) {
      this.downloads++;
      const text = this.blobs.get(id)!;
      return text === this.broken ? json({}, 500) : new Response(text);
    }
    const tree = this.commits.get(id);
    if (!tree) {
      return json({}, 404);
    }
    return path.startsWith('trees/')
      ? json({
          tree: Object.entries(this.trees.get(tree)!).map(([p, sha]) => ({
            path: p,
            sha,
            type: 'blob',
          })),
        })
      : json({ tree: { sha: tree }, author: { date: '2027-01-02T08:14:00Z' } });
  };

  private parents = new Map<string, string>();

  private tree(tree: Record<string, string>): string {
    const sha = `tree${this.trees.size}`;
    this.trees.set(sha, tree);
    return sha;
  }

  private commit(tree: string): string {
    const sha = `commit${this.commits.size}`;
    this.commits.set(sha, tree);
    return sha;
  }
}

describe('GithubSyncService', () => {
  let files: Map<string, string>;
  let repo: FakeRepo;
  let sync: GithubSyncService;
  let storage: ReturnType<typeof memoryStorage>;
  let reviews: SyncReview[];
  let answer: (review: SyncReview) => Choices | undefined;

  const open = async (local: Record<string, string>) => {
    files = new Map(Object.entries(local));
    storage = memoryStorage(files);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: StorageService, useValue: storage }],
    });
    sync = TestBed.inject(GithubSyncService);
    sync.setConfig({ owner: 'o', repo: 'r', branch: 'main' });
    // La fenêtre est testée à part : ici on répond à sa place.
    (sync as unknown as { review: unknown }).review = async (review: SyncReview) => {
      reviews.push(review);
      return answer(review);
    };
    TestBed.tick();
    await settle();
    // Passe après la copie faite à l'ouverture, quelle que soit sa durée.
    await TestBed.inject(BackupService).create('open');
  };

  const edit = (list: string) => TestBed.inject(TaskService).data.restore(JSON.parse(list));
  const localTasks = () =>
    JSON.parse(files.get('tasks.json')!).map((t: { title: string }) => t.title);
  const remoteTasks = () =>
    JSON.parse(repo.file('tasks.json')!).map((t: { title: string }) => t.title);

  beforeEach(async () => {
    repo = new FakeRepo();
    await repo.push({ 'README.md': 'x' });
    reviews = [];
    answer = () => undefined;
    vi.stubGlobal('fetch', repo.fetch);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('premier envoi : les données du projet, sans les fichiers internes', async () => {
    await open({ 'tasks.json': tasks('A'), 'document.json': full });
    expect(await sync.sync('t')).toMatchObject({ pushed: true, sent: ['1 tâche', '1 page'] });
    expect(repo.file('document.json')).toBe(full);
    expect(repo.file('README.md')).toBe('x');
    expect(repo.file(SYNC_STATE_FILE)).toBeUndefined();
  });

  it('ne télécharge ni n’envoie rien quand tout est à jour', async () => {
    await open({ 'tasks.json': tasks('A'), 'document.json': full });
    await sync.sync('t');
    const head = repo.head;
    repo.downloads = 0;
    expect(await sync.sync('t')).toMatchObject({ pushed: false, sent: [], received: [] });
    expect([repo.head, repo.downloads]).toEqual([head, 0]);
  });

  it('réunit sans question des changements différents', async () => {
    await open({ 'tasks.json': tasks('A', 'B'), 'document.json': full });
    await sync.sync('t');
    await repo.push({ 'tasks.json': tasks('A', 'B distant') });
    await edit(tasks('A ici', 'B'));

    expect(await sync.sync('t')).toMatchObject({ received: ['1 tâche'], sent: ['1 tâche'] });
    expect(reviews).toEqual([]);
    expect(localTasks()).toEqual(['A ici', 'B distant']);
    expect(remoteTasks()).toEqual(['A ici', 'B distant']);
    // L'état d'avant a été copié.
    const [backup] = TestBed.inject(BackupService).backups();
    expect(backup.reason).toBe('sync');
  });

  it('reprend une suppression faite ailleurs, et envoie celles d’ici', async () => {
    await open({ 'tasks.json': tasks('A', 'B', 'C') });
    await sync.sync('t');
    await repo.push({ 'tasks.json': tasks('A', 'B') });
    await edit(JSON.stringify(JSON.parse(tasks('A', 'B', 'C')).slice(1)));
    await sync.sync('t');
    expect(localTasks()).toEqual(['B']);
    expect(remoteTasks()).toEqual(['B']);
  });

  it('applique les choix faits pour un conflit', async () => {
    await open({ 'tasks.json': tasks('A') });
    await sync.sync('t');
    await repo.push({ 'tasks.json': tasks('A distant') });
    await edit(tasks('A ici'));
    answer = ({ conflicts }) => ({ [conflicts[0].id]: 'remote' });
    await sync.sync('t');
    expect(localTasks()).toEqual(['A distant']);
  });

  it('annuler ne modifie rien', async () => {
    await open({ 'tasks.json': tasks('A') });
    await sync.sync('t');
    await repo.push({ 'tasks.json': tasks('A distant') });
    await edit(tasks('A ici'));
    const before = new Map(files);
    const head = repo.head;
    expect(await sync.sync('t')).toMatchObject({ cancelled: true });
    expect(files).toEqual(before);
    expect(repo.head).toBe(head);
  });

  it('garde ce qui est modifié ici pendant que la question est posée', async () => {
    await open({ 'tasks.json': tasks('A', 'B') });
    await sync.sync('t');
    await repo.push({ 'tasks.json': tasks('A distant', 'B') });
    await edit(tasks('A ici', 'B'));
    answer = ({ conflicts }) => {
      void edit(tasks('A ici', 'B ici'));
      return { [conflicts[0].id]: 'remote' };
    };
    await sync.sync('t');
    expect(remoteTasks()).toEqual(['A distant', 'B ici']);
  });

  it('la récupération n’envoie rien, et l’envoi suivant n’oublie rien', async () => {
    await open({ 'tasks.json': tasks('A', 'B') });
    await sync.sync('t');
    await repo.push({ 'tasks.json': tasks('A distant', 'B') });
    await edit(tasks('A', 'B ici'));
    const head = repo.head;
    expect(await sync.pull('t')).toMatchObject({ received: ['1 tâche'], pushed: false });
    expect(repo.head).toBe(head);
    expect(localTasks()).toEqual(['A distant', 'B ici']);
    await sync.sync('t');
    expect(remoteTasks()).toEqual(['A distant', 'B ici']);
  });

  it('si l’écriture ici échoue, la version commune ne change pas et rien n’est envoyé', async () => {
    await open({ 'tasks.json': tasks('A') });
    await sync.sync('t');
    const state = files.get(SYNC_STATE_FILE);
    await repo.push({ 'tasks.json': tasks('A distant') });
    const head = repo.head;
    const write = storage.write;
    storage.write = async (path, content) => {
      if (path === 'tasks.json') {
        throw new Error('disque plein');
      }
      return write(path, content);
    };
    await expect(sync.sync('t')).rejects.toThrow('disque plein');
    expect(files.get(SYNC_STATE_FILE)).toBe(state);
    expect(repo.head).toBe(head);
  });

  it('signale un envoi fait au même moment par un autre appareil', async () => {
    await open({ 'tasks.json': tasks('A') });
    await sync.sync('t');
    await edit(tasks('A ici'));
    repo.beforePatch = async () => {
      repo.beforePatch = undefined;
      await repo.push({ 'tasks.json': tasks('A', 'B') });
    };
    await expect(sync.sync('t')).rejects.toThrow('Relancez');
    await sync.sync('t');
    expect(remoteTasks()).toEqual(['A ici', 'B']);
  });

  it('un fichier absent ici n’efface pas celui de GitHub', async () => {
    await open({ 'tasks.json': tasks('A'), 'document.json': full });
    await sync.sync('t');
    const state = files.get(SYNC_STATE_FILE)!;
    TestBed.resetTestingModule();
    await open({ [SYNC_STATE_FILE]: state });
    await sync.sync('t');
    expect(remoteTasks()).toEqual(['A']);
    expect(localTasks()).toEqual(['A']);
    expect(files.get('document.json')).toBe(full);
  });

  it('une tâche créée dans un projet neuf puis supprimée ne revient pas', async () => {
    await open({});
    await edit(tasks('A', 'B'));
    await sync.sync('t');
    await edit(tasks('A'));
    await sync.sync('t');
    expect(remoteTasks()).toEqual(['A']);
  });

  it('des documents vides ici demandent avant de vider la sauvegarde', async () => {
    await open({ 'document.json': full, 'tasks.json': '[]' });
    await sync.sync('t');
    await TestBed.inject(DocumentService).replaceAll([]);
    answer = ({ deletions }) => ({ [deletions[0].id]: 'local' });
    await sync.sync('t');
    expect(reviews[0].deletions).toHaveLength(1);
    expect(repo.file('document.json')).toBe(full);
    expect(files.get('document.json')).toBe(full);
  });

  it('garde les documents d’ici si la sauvegarde n’en contient aucun', async () => {
    await repo.push({ 'document.json': '[]', 'tasks.json': '[]' });
    await open({ 'document.json': full });
    await sync.pull('t');
    expect(files.get('document.json')).toBe(full);
  });

  it('récupère la sauvegarde quand le fichier d’ici est vide, et refuse de l’envoyer', async () => {
    await repo.push({ 'document.json': full });
    await open({ 'document.json': '', 'tasks.json': '[]' });
    await expect(sync.sync('t')).rejects.toThrow('illisible');
    await sync.pull('t');
    expect(files.get('document.json')).toBe(full);
  });

  it('synchronise les sous-kanbans', async () => {
    const board = { id: 'b', name: 'Site', color: '#000', tags: ['ui'], columns: [] };
    await open({ 'document.json': full });
    await TestBed.inject(SubBoardService).save(board);
    await sync.sync('t');
    await repo.push({ 'sub-kanbans.json': JSON.stringify([{ ...board, name: 'Distant' }]) });
    await sync.pull('t');
    expect(TestBed.inject(SubBoardService).boards()[0].name).toBe('Distant');
  });

  it.each([
    ['un téléchargement échoue', tasks('Panne'), (text: string) => (repo.broken = text)],
    ['un fichier reçu est abîmé', '[{"id"', () => undefined],
  ])('ne modifie rien ici si %s', async (_, text, breakIt) => {
    await repo.push({ 'tasks.json': text, 'document.json': full });
    breakIt(text);
    await open({ 'document.json': full.replace('<p>A</p>', '<p>ici</p>'), 'tasks.json': '[]' });
    const before = new Map(files);
    await expect(sync.pull('t')).rejects.toThrow();
    expect(files).toEqual(before);
  });
});

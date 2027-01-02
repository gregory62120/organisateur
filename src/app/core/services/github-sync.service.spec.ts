import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { DocumentService } from './document.service';
import { GithubSyncService } from './github-sync.service';
import { StorageService } from './storage.service';
import { SubBoardService } from './sub-board.service';

const full = JSON.stringify([{ id: 'a', parentId: null, title: 'A', content: '<p>A</p>' }]);

describe('GithubSyncService, documents', () => {
  let files: Map<string, string>;
  let remote: string | null;
  let blobs: string[];
  let subBoards: string;
  let sync: GithubSyncService;
  let documents: DocumentService;

  const start = (local: string) => {
    files = new Map([
      ['document.json', local],
      ['tasks.json', '[]'],
    ]);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: StorageService,
          useValue: {
            projectOpened: signal(1),
            isOpen: signal(true),
            getRoot: () => files,
            read: async (path: string) => {
              if (!files.has(path)) {
                throw new DOMException('absent', 'NotFoundError');
              }
              return files.get(path);
            },
            write: async (path: string, content: string) => void files.set(path, content),
          },
        },
      ],
    });
    sync = TestBed.inject(GithubSyncService);
    documents = TestBed.inject(DocumentService);
    sync.setConfig({ owner: 'o', repo: 'r', branch: 'main' });
    TestBed.tick();
  };

  beforeEach(() => {
    blobs = [];
    subBoards = '[]';
    remote = full;
    vi.stubGlobal('fetch', async (url: string, options?: RequestInit) => {
      if (url.endsWith('/git/blobs')) {
        blobs.push(JSON.parse(options!.body as string).content);
      }
      if (url.includes('/contents/')) {
        const other = url.includes('sub-kanbans.json') ? subBoards : '[]';
        const body = url.includes('document.json') ? remote : other;
        return body === null ? new Response('', { status: 404 }) : new Response(body);
      }
      return new Response(JSON.stringify({ sha: 's', object: { sha: 's' }, tree: { sha: 's' } }));
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('envoie les documents même si la page Documents n’a jamais été ouverte', async () => {
    start(full);
    await sync.sync('t');
    expect(blobs).toContain(full);
  });

  it('n’envoie rien si document.json est illisible', async () => {
    start('[{"id"');
    await expect(sync.sync('t')).rejects.toThrow('Rien n');
    expect(blobs).toEqual([]);
  });

  it('refuse de remplacer une sauvegarde remplie par des documents vides', async () => {
    start('[]');
    await expect(sync.sync('t')).rejects.toThrow('sauvegarde GitHub a du contenu');
    expect(blobs).toEqual([]);
  });

  it('accepte des documents vides pour un dépôt qui n’en a pas encore', async () => {
    remote = null;
    start('[]');
    await sync.sync('t');
    expect(blobs).toContain('[]');
  });

  it('garde les documents d’ici si la sauvegarde n’en contient aucun', async () => {
    remote = '[]';
    start(full);
    expect(await sync.pull('t')).toEqual({ documentsKept: true });
    expect(documents.allPages()).toHaveLength(1);
    expect(files.get('document.json')).toBe(full);
  });

  it('récupère et enregistre la sauvegarde quand le fichier d’ici est vide', async () => {
    start('');
    expect(await sync.pull('t')).toEqual({ documentsKept: false });
    expect(JSON.parse(files.get('document.json')!)[0].content).toBe('<p>A</p>');
  });

  it('envoie et récupère les sous-kanbans', async () => {
    const boards = [{ id: 'b', name: 'Site', color: '#000', tags: ['ui'], columns: [] }];
    start(full);
    // Laisse finir le chargement du projet, qui remplirait sinon la liste après coup.
    await new Promise((resolve) => setTimeout(resolve));
    await TestBed.inject(SubBoardService).replaceAll(boards);
    await sync.sync('t');
    expect(blobs.map((blob) => JSON.parse(blob))).toContainEqual(boards);

    subBoards = JSON.stringify([{ ...boards[0], name: 'Distant' }]);
    await sync.pull('t');
    expect(TestBed.inject(SubBoardService).boards()[0].name).toBe('Distant');
  });
});

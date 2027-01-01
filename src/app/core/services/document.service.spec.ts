import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { DocumentPage } from '../../features/tiptap/src/models/document-page.model';
import { DocumentService, isBlank } from './document.service';
import { StorageService } from './storage.service';

const page = (id: string, content: string, parentId: string | null = null): DocumentPage => ({
  id,
  parentId,
  title: id,
  content,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
});

const FILE = 'document.json';

/** Projets simulés : un dossier = une Map de fichiers. */
function fakeStorage() {
  const opened = signal(0);
  let root: Map<string, string> | undefined;
  return {
    projectOpened: opened.asReadonly(),
    getRoot: () => root,
    open(files: Map<string, string>) {
      root = files;
      opened.update((n) => n + 1);
    },
    read: vi.fn(async (path: string) => {
      if (!root?.has(path)) {
        throw new DOMException('absent', 'NotFoundError');
      }
      return root.get(path);
    }),
    write: vi.fn(async (path: string, content: string, target = root) => {
      target?.set(path, content);
    }),
  };
}

describe('DocumentService', () => {
  let storage: ReturnType<typeof fakeStorage>;
  let service: DocumentService;

  const open = async (content?: string) => {
    const files = new Map(content === undefined ? [] : [[FILE, content]]);
    storage.open(files);
    TestBed.tick();
    await service.ensureLoaded();
    return files;
  };

  beforeEach(() => {
    storage = fakeStorage();
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: StorageService, useValue: storage }],
    });
    service = TestBed.inject(DocumentService);
  });

  it('charge les documents dès l’ouverture du projet, sans rien réécrire', async () => {
    await open(JSON.stringify([page('a', '<p>A</p>')]));

    expect(service.status()).toBe('ready');
    expect(service.allPages()[0].content).toBe('<p>A</p>');
    expect(storage.write).not.toHaveBeenCalled();
  });

  it.each([
    ['vide', ''],
    ['tronqué', '[{"id":"a","content":"<p>pré'],
    ['d’un autre format', '{"a":1}'],
  ])('n’écrase jamais un fichier %s', async (_, content) => {
    const files = await open(content);

    service.refreshRootPage();
    service.updateContent('a', '<p>x</p>');
    await service.flush();

    expect(service.status()).toBe('error');
    expect(service.error()).toContain(FILE);
    expect(files.get(FILE)).toBe(content);
  });

  it('réessaie une lecture momentanément impossible', async () => {
    storage.read.mockRejectedValueOnce(new DOMException('occupé', 'NotReadableError'));
    await open(JSON.stringify([page('a', '<p>A</p>')]));

    expect(service.status()).toBe('ready');
    expect(service.allPages()).toHaveLength(1);
  });

  it('crée la page racine quand le fichier n’existe pas encore', async () => {
    const files = await open();
    service.refreshRootPage();
    await service.flush();

    expect(JSON.parse(files.get(FILE)!)).toHaveLength(1);
  });

  it('regroupe les frappes et enregistre la dernière version', async () => {
    const files = await open(JSON.stringify([page('a', ''), page('b', '<p>B</p>')]));
    service.updateContent('a', '<p>1</p>');
    service.updateContent('a', '<p>2</p>');
    expect(service.saving()).toBe(true);
    await service.flush();

    expect(storage.write).toHaveBeenCalledTimes(1);
    expect(JSON.parse(files.get(FILE)!).map((p: DocumentPage) => p.content)).toEqual([
      '<p>2</p>',
      '<p>B</p>',
    ]);
    expect(service.saving()).toBe(false);
  });

  it('signale une écriture échouée et garde les modifications à enregistrer', async () => {
    const files = await open(JSON.stringify([page('a', '')]));
    storage.write.mockRejectedValueOnce(new Error('disque plein'));
    service.updateContent('a', '<p>1</p>');
    await service.flush();
    expect(service.error()).toContain('disque plein');
    expect(service.saving()).toBe(true);

    await service.flush();
    expect(service.error()).toBeNull();
    expect(files.get(FILE)).toContain('<p>1</p>');
  });

  it('écrit les modifications en attente dans leur projet quand on en ouvre un autre', async () => {
    const first = await open(JSON.stringify([page('a', '')]));
    service.updateContent('a', '<p>premier</p>');
    const other = JSON.stringify([page('z', '<p>second</p>')]);
    const second = await open(other);

    expect(first.get(FILE)).toContain('premier');
    expect(second.get(FILE)).toBe(other);
    expect(service.allPages().map((p) => p.id)).toEqual(['z']);
  });

  it('replaceAll répare un fichier abîmé en gardant une copie', async () => {
    const files = await open('[{"id":"a"');
    await service.replaceAll([page('a', '<p>sauvegarde</p>')]);

    expect(service.status()).toBe('ready');
    expect(files.get(FILE)).toContain('sauvegarde');
    const copy = [...files.keys()].find((name) => name.startsWith('document.abime-'));
    expect(files.get(copy!)).toBe('[{"id":"a"');
  });

  it('isBlank ne confond pas une page avec un dessin et une page vide', () => {
    expect(isBlank([])).toBe(true);
    expect(isBlank([page('a', '<p></p>'), page('b', '<p> &nbsp;<br></p>')])).toBe(true);
    expect(isBlank([page('a', '<div data-drawing="1"></div>')])).toBe(false);
  });
});

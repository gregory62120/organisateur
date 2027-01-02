import { TestBed } from '@angular/core/testing';

import { PopupService } from './popup/popup';
import { RecentProject, RecentProjectService } from './recent-project.service';
import { StorageService } from './storage.service';

describe('StorageService, réouverture du dernier projet', () => {
  let recent: RecentProject | null;
  let saved: RecentProject[];
  let permission: PermissionState;
  let answer: PermissionState;
  let exists: boolean;
  let popups: number;
  let storage: StorageService;

  const folder = (name = 'Mon organisation') =>
    ({
      name,
      queryPermission: async () => permission,
      requestPermission: async () => answer,
      keys: () => ({
        next: async () => {
          if (!exists) {
            throw new DOMException('absent', 'NotFoundError');
          }
          return { done: true, value: undefined };
        },
      }),
    }) as unknown as FileSystemDirectoryHandle;

  beforeEach(() => {
    saved = [];
    permission = 'prompt';
    answer = 'granted';
    exists = true;
    popups = 0;
    recent = { name: 'Mon organisation', date: '2027-01-02T18:31:00Z', handle: folder() };
    TestBed.configureTestingModule({
      providers: [
        {
          provide: RecentProjectService,
          useValue: {
            get: async () => recent,
            save: async (project: RecentProject) => void saved.push(project),
          },
        },
        { provide: PopupService, useValue: { openPopup: () => popups++ } },
      ],
    });
    storage = TestBed.inject(StorageService);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('rouvre tout seul si l’accès est déjà accordé', async () => {
    permission = 'granted';
    await storage.requireProject();
    expect(storage.root()?.name).toBe('Mon organisation');
    expect([storage.projectOpened(), popups]).toEqual([1, 0]);
  });

  it('sinon le propose, et l’ouvre au clic', async () => {
    await storage.requireProject();
    expect([storage.isOpen(), popups, storage.recent()?.name]).toEqual([
      false,
      1,
      'Mon organisation',
    ]);
    await storage.reopen();
    expect(storage.isOpen()).toBe(true);
  });

  it('dit pourquoi quand l’accès est refusé', async () => {
    answer = 'denied';
    await storage.start();
    await expect(storage.reopen()).rejects.toThrow();
    expect(storage.reopenError()).toContain('accès');
    expect(storage.isOpen()).toBe(false);
  });

  it('dit pourquoi quand le dossier a disparu', async () => {
    permission = 'granted';
    exists = false;
    await storage.requireProject();
    expect([storage.isOpen(), popups]).toEqual([false, 1]);
    expect(storage.reopenError()).toContain('introuvable');
  });

  it('sur tablette, rouvre les données du navigateur', async () => {
    recent = { name: 'Mon projet', date: '2027-01-02T18:31:00Z' };
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => folder('') } });
    await storage.start();
    expect(storage.isOpen()).toBe(true);
    expect(saved).toMatchObject([{ name: 'Mon projet' }]);
    expect(saved[0].handle).toBeUndefined();
  });

  it('ne remplace pas un projet ouvert à la main pendant le démarrage', async () => {
    permission = 'granted';
    vi.stubGlobal('showDirectoryPicker', async () => folder('Autre'));
    const starting = storage.start();
    await storage.openProject();
    await starting;
    expect(storage.root()?.name).toBe('Autre');
    expect(storage.projectOpened()).toBe(1);
    expect(saved.map((project) => project.name)).toEqual(['Autre']);
  });

  it('sans projet connu, n’ouvre rien', async () => {
    recent = null;
    await storage.start();
    expect([storage.isOpen(), storage.recent()]).toEqual([false, null]);
  });
});

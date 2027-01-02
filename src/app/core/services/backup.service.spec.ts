import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { BACKUP_DIR, BackupService, MAX_BACKUPS } from './backup.service';
import { DocumentService } from './document.service';
import { ProjectDataService } from './project-data.service';
import { StorageService } from './storage.service';
import { TaskService } from './task.service';
import { memoryStorage } from './testing-storage';

const docs = (text: string) =>
  JSON.stringify([{ id: 'a', parentId: null, title: 'A', content: `<p>${text}</p>` }]);

describe('BackupService', () => {
  let files: Map<string, string>;
  let storage: ReturnType<typeof memoryStorage>;
  let service: BackupService;

  const folders = () => storage.directories(BACKUP_DIR);

  beforeEach(async () => {
    files = new Map([
      ['document.json', docs('un')],
      ['tasks.json', '[{"id":"t1","title":"T"}]'],
      ['contract.json', '[]'],
    ]);
    storage = memoryStorage(files);
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: StorageService, useValue: storage }],
    });
    service = TestBed.inject(BackupService);
    TestBed.tick();
    await vi.waitFor(() => expect(service.backups()).toHaveLength(1));
    await TestBed.inject(ProjectDataService).ready();
  });

  it('fait une copie à l’ouverture du projet', async () => {
    expect(service.backups()).toMatchObject([
      { reason: 'open', counts: { 'tasks.json': 1, 'document.json': 1 }, noDocuments: false },
    ]);
    expect(files.get(`${BACKUP_DIR}/${service.backups()[0].name}/document.json`)).toBe(docs('un'));
  });

  it('ne refait pas une copie identique', async () => {
    await service.create('manual');
    const count = service.backups().length;
    expect(await service.create('manual')).toBe(false);
    expect(await folders()).toHaveLength(count);
  });

  it(`garde ${MAX_BACKUPS} copies, dont la dernière avec des documents`, async () => {
    files.set(`${BACKUP_DIR}/a-moi/note.txt`, 'x');
    await TestBed.inject(DocumentService).replaceAll([]);
    for (let i = 0; i < MAX_BACKUPS + 3; i++) {
      files.set('tasks.json', JSON.stringify([{ id: `${i}` }]));
      await new Promise((resolve) => setTimeout(resolve, 2));
      await service.create('manual');
    }
    expect(service.backups()).toHaveLength(MAX_BACKUPS);
    expect(service.backups().filter((backup) => !backup.noDocuments)).toHaveLength(1);
    // Un dossier qui n'est pas une copie n'est ni listé ni supprimé.
    expect(await folders()).toHaveLength(MAX_BACKUPS + 1);
    expect(files.has(`${BACKUP_DIR}/a-moi/note.txt`)).toBe(true);
  });

  it('restaure seulement ce qui est choisi, après avoir copié l’état actuel', async () => {
    const first = service.backups()[0];
    await TestBed.inject(DocumentService).replaceAll([]);
    await TestBed.inject(TaskService).data.restore([]);

    await service.restore(first, ['document.json']);

    expect(files.get('document.json')).toBe(docs('un'));
    expect(JSON.parse(files.get('tasks.json')!)).toEqual([]);
    const latest = service.backups()[0];
    expect(latest.reason).toBe('restore');
    expect(files.get(`${BACKUP_DIR}/${latest.name}/document.json`)).toBe('[]');
  });

  it('ne modifie rien si la copie est abîmée', async () => {
    const first = service.backups()[0];
    files.set(`${BACKUP_DIR}/${first.name}/document.json`, '[{');
    files.set('document.json', docs('deux'));
    await expect(service.restore(first, ['tasks.json', 'document.json'])).rejects.toThrow(
      'illisible',
    );
    expect(files.get('document.json')).toBe(docs('deux'));
  });

  it('ne restaure pas si l’état actuel n’a pas pu être copié', async () => {
    const first = service.backups()[0];
    await TestBed.inject(DocumentService).replaceAll([]);
    storage.write = async () => {
      throw new Error('disque plein');
    };
    await expect(service.restore(first, ['document.json'])).rejects.toThrow('disque plein');
    expect(files.get('document.json')).toBe('[]');
    expect(service.error()).toContain('disque plein');
  });

  it('ignore une copie interrompue', async () => {
    files.set(`${BACKUP_DIR}/2026-01-01T00-00-00-000Z/tasks.json`, '[]');
    files.set('tasks.json', '[]');
    await service.create('manual');
    expect(service.backups().some((backup) => backup.name.startsWith('2026-01-01'))).toBe(false);
  });
});

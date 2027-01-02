import { Injectable } from '@angular/core';

/** Dernier projet ouvert sur cet appareil. */
export interface RecentProject {
  name: string;
  /** Date de la dernière ouverture. */
  date: string;
  /** Dossier choisi ; absent sur tablette, où les données sont dans le navigateur. */
  handle?: FileSystemDirectoryHandle;
}

const DATABASE = 'tf-projet';
const STORE = 'recent';
const KEY = 'dernier';

/**
 * Retient le dernier projet ouvert. IndexedDB est le seul stockage du navigateur capable de garder
 * l'accès à un dossier. En cas d'échec, rien n'est retenu : on ouvre le projet à la main.
 */
@Injectable({ providedIn: 'root' })
export class RecentProjectService {
  async get(): Promise<RecentProject | null> {
    try {
      return (await this.run<RecentProject>('readonly', (store) => store.get(KEY))) ?? null;
    } catch {
      return null;
    }
  }

  async save(project: RecentProject): Promise<void> {
    try {
      await this.run('readwrite', (store) => store.put(project, KEY));
    } catch {
      // Navigation privée ou stockage plein : le projet sera simplement à rouvrir à la main.
    }
  }

  private run<T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore) => IDBRequest,
  ): Promise<T | undefined> {
    return new Promise((resolve, reject) => {
      const opening = indexedDB.open(DATABASE, 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const database = opening.result;
        const transaction = database.transaction(STORE, mode);
        const request = action(transaction.objectStore(STORE));
        transaction.oncomplete = () => {
          database.close();
          resolve(request.result as T | undefined);
        };
        transaction.onabort = () => {
          database.close();
          reject(transaction.error);
        };
      };
    });
  }
}

import { signal } from '@angular/core';

/** Dossier de projet en mémoire, pour les tests. */
export function memoryStorage(files: Map<string, string>) {
  const root = {};
  return {
    projectOpened: signal(1),
    isOpen: signal(true),
    getRoot: () => root,
    read: async (path: string) => {
      if (!files.has(path)) {
        throw new DOMException('absent', 'NotFoundError');
      }
      return files.get(path);
    },
    write: async (path: string, content: string) => void files.set(path, content),
    directories: async (path: string) => [
      ...new Set(
        [...files.keys()]
          .filter((file) => file.startsWith(`${path}/`))
          .map((file) => file.split('/')[1]),
      ),
    ],
    removeDirectory: async (path: string) => {
      for (const file of [...files.keys()]) {
        if (file.startsWith(`${path}/`)) {
          files.delete(file);
        }
      }
    },
  };
}

/** Laisse finir le chargement du projet et la copie faite à l'ouverture. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 15));

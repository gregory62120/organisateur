import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { DocumentPage } from '../../features/tiptap/src/models/document-page.model';
import { StorageService } from './storage.service';

export const DOCUMENT_FILE = 'document.json';

/** Délai avant l'écriture : une rafale de frappes ne réécrit le fichier qu'une fois. */
const SAVE_DELAY = 500;

const READ_ATTEMPTS = 3;

/** `error` : document.json existe mais n'a pas pu être lu ; il n'est alors jamais réécrit. */
export type DocumentStatus = 'idle' | 'loading' | 'ready' | 'error';

/** Lit le contenu de document.json ; lève une erreur s'il n'a pas la forme attendue. */
export function parsePages(json: string): DocumentPage[] {
  const pages: unknown = JSON.parse(json);
  if (!Array.isArray(pages) || pages.some((page) => typeof page?.id !== 'string')) {
    throw new Error('Format inattendu');
  }
  return pages;
}

/** Vrai si aucune page ne contient quoi que ce soit (texte, image, dessin…). */
export function isBlank(pages: DocumentPage[]): boolean {
  return pages.every((page) => !(page.content ?? '').replace(/<\/?(p|br)\b[^>]*>|&nbsp;|\s/g, ''));
}

/**
 * Pages de documents, enregistrées dans document.json.
 *
 * - le fichier est chargé dès l'ouverture du projet ;
 * - un fichier illisible n'est jamais écrasé ;
 * - les écritures sont regroupées et se suivent, dans le projet d'où viennent les pages.
 */
@Injectable({
  providedIn: 'root',
})
export class DocumentService {
  private readonly documentsState = signal<DocumentPage[]>([]);

  /**
   * La page à afficher.
   */
  readonly documents = computed(() => {
    const document = this.documentsState();
    return document.filter((page) => page.id == this.currentPageId());
  });

  /** Toutes les pages chargées (utilisé par la recherche). */
  readonly allPages = this.documentsState.asReadonly();

  /**
   * Identifiant de la page actuellement affichée.
   */
  private readonly currentPageIdState = signal<string | null>(null);

  readonly currentPageId = this.currentPageIdState.asReadonly();

  private storage = inject(StorageService);

  private readonly router = inject(Router);

  private readonly statusState = signal<DocumentStatus>('idle');

  readonly status = this.statusState.asReadonly();

  private readonly errorState = signal<string | null>(null);

  /** Message d'erreur de la dernière lecture / écriture (null si tout va bien). */
  readonly error = this.errorState.asReadonly();

  /** Vrai tant que des modifications ne sont pas dans le fichier. */
  private readonly dirty = signal(false);

  private readonly writing = signal(false);

  readonly saving = computed(() => this.dirty() || this.writing());

  /** Accès au fichier, pour la synchronisation et les copies de sauvegarde. */
  readonly data = {
    items: () => this.documentsState(),
    ready: async () => {
      await this.ensureLoaded();
      if (this.statusState() === 'error' && this.unreadable === undefined) {
        // Le contenu n'est pas connu : on réessaie plutôt que de le traiter comme absent.
        await this.load();
        if (this.statusState() === 'error' && this.unreadable === undefined) {
          throw new Error(this.errorState() ?? `${DOCUMENT_FILE} n'a pas pu être lu.`);
        }
      }
      await this.flush();
    },
    isUnreadable: () => this.statusState() === 'error',
    get unreadable(): boolean {
      return this.isUnreadable();
    },
    isMissing: () => this.wasMissing,
    get missing(): boolean {
      return this.isMissing();
    },
    synced: () => {
      this.wasMissing = false;
    },
    error: () => this.errorState(),
    restore: (pages: DocumentPage[]) => this.replaceAll(pages),
  };

  /** Le fichier était absent à l'ouverture du projet. */
  private wasMissing = false;

  /** Projet d'où viennent les pages en mémoire. */
  private root?: FileSystemDirectoryHandle;

  /** Contenu du fichier quand il a été lu mais n'est pas exploitable. */
  private unreadable?: string;

  private loading: Promise<void> = Promise.resolve();

  private loadId = 0;

  private writeQueue: Promise<void> = Promise.resolve();

  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    effect(() => {
      if (this.storage.projectOpened() > 0) {
        untracked(() => void this.load());
      }
    });

    // Dernières frappes : écrites dès que l'onglet passe en arrière-plan, sinon on prévient.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        void this.flush();
      }
    });
    window.addEventListener('beforeunload', (event) => {
      if (this.saving()) {
        void this.flush();
        event.preventDefault();
      }
    });
  }

  /**
   * Nom affiché d'une page : le texte du lien qui y mène dans sa page parente (c'est là que
   * l'utilisateur la nomme), à défaut son titre enregistré.
   */
  pageTitle(page: DocumentPage): string {
    const parent = page.parentId ? this.getPagebyId(page.parentId) : undefined;
    if (parent) {
      const link = new RegExp(
        `<a\\b[^>]*href="[^"]*/document/${page.id}"[^>]*>([\\s\\S]*?)</a>`,
      ).exec(parent.content);
      const text = link?.[1]
        .replace(/<[^>]*>/g, '')
        .replace(/^\s*📄\s*/, '')
        .trim();
      if (text) {
        return text;
      }
    }
    return page.title;
  }

  /**
   * Retourne une page avec son identifiant.
   */
  getPagebyId(id: string): DocumentPage | undefined {
    return this.documentsState().find((page) => page.id === id);
  }

  /** Affiche la page de l'URL si elle existe, sinon la page racine (créée au besoin). */
  refreshRootPage(): void {
    const id = this.getCurrentDocumentIdFromUrl();

    if (id && this.getPagebyId(id)) {
      this.setCurrentPageId(id);
    } else {
      this.getOrCreateRootPage();
    }
  }

  /** (Re)lit document.json dans le projet ouvert. */
  load(): Promise<void> {
    this.loading = this.read(++this.loadId);
    return this.loading;
  }

  /** Attend la fin du chargement ; sans projet, propose d'en ouvrir un. */
  async ensureLoaded(): Promise<void> {
    if (!this.storage.getRoot()) {
      await this.storage.read(DOCUMENT_FILE);
      return;
    }
    await this.loading;
  }

  private async read(id: number): Promise<void> {
    const root = this.storage.getRoot();
    if (!root) {
      return;
    }
    // Plus aucune modification pendant le chargement ; celles en attente vont dans leur projet.
    this.statusState.set('loading');
    await this.flush();

    let content: string | undefined;
    let failure: string | null = null;
    let pages: DocumentPage[] = [];
    let missing = false;
    try {
      content = await this.readFile();
      pages = parsePages(content);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'NotFoundError')) {
        failure =
          content === undefined
            ? `${DOCUMENT_FILE} n'a pas pu être lu. Il n'a pas été modifié.`
            : `${DOCUMENT_FILE} est ${content.trim() ? 'abîmé' : 'vide'}. Il n'a pas été modifié.`;
      } else {
        missing = true;
      }
      // Fichier absent : nouveau projet, il sera créé à la première écriture.
    }

    if (id !== this.loadId) {
      return;
    }
    this.root = root;
    this.wasMissing = missing;
    this.dirty.set(false);
    this.unreadable = failure ? content : undefined;
    this.documentsState.set(pages);
    this.errorState.set(failure);
    this.statusState.set(failure ? 'error' : 'ready');
  }

  /** Le fichier peut être momentanément indisponible (écriture en cours, antivirus, cloud…). */
  private async readFile(): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      try {
        return (await this.storage.read(DOCUMENT_FILE)) ?? '';
      } catch (error) {
        const missing = error instanceof DOMException && error.name === 'NotFoundError';
        if (missing || attempt === READ_ATTEMPTS) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
      }
    }
  }

  /** Modifie les pages et programme l'enregistrement. Sans effet si le fichier n'est pas chargé. */
  private change(update: (pages: DocumentPage[]) => DocumentPage[]): void {
    if (this.statusState() !== 'ready') {
      return;
    }
    this.documentsState.update(update);
    this.dirty.set(true);
    this.timer ??= setTimeout(() => void this.flush(), SAVE_DELAY);
  }

  /** Écrit tout de suite les modifications en attente. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.writeQueue = this.writeQueue.then(async () => {
      if (!this.dirty() || !this.root) {
        return;
      }
      this.dirty.set(false);
      this.writing.set(true);
      try {
        await this.storage.write(DOCUMENT_FILE, JSON.stringify(this.documentsState()), this.root);
        this.errorState.set(null);
      } catch (error) {
        this.dirty.set(true);
        this.errorState.set(
          `${DOCUMENT_FILE} n'a pas pu être enregistré : ${error instanceof Error ? error.message : error}`,
        );
      } finally {
        this.writing.set(false);
      }
    });
    return this.writeQueue;
  }

  getOrCreateRootPage(): DocumentPage {
    const rootPage = this.documentsState().find((page) => page.parentId === null);

    if (rootPage) {
      this.setCurrentPageId(rootPage.id);
      return rootPage;
    }

    const now = new Date().toISOString();

    const root: DocumentPage = {
      id: crypto.randomUUID(),
      parentId: null,
      title: 'Espace de travail de test',
      content: '<p></p>',
      createdAt: now,
      updatedAt: now,
    };

    this.change((documents) => [...documents, root]);

    this.setCurrentPageId(root.id);

    return root;
  }

  /**
   * Définit la page actuellement ouverte.
   */
  setCurrentPageId(id: string): void {
    this.currentPageIdState.set(id);
  }

  createChildOfCurrentPage(title = 'Nouvelle page'): DocumentPage {
    const parentId = this.currentPageIdState();

    if (!parentId) {
      throw new Error('Aucune page courante.');
    }

    return this.createChild(parentId, title);
  }

  createChild(parentId: string, title = 'Nouvelle page'): DocumentPage {
    const now = new Date().toISOString();

    const page: DocumentPage = {
      id: crypto.randomUUID(),
      parentId,
      title,
      content: '<p></p>',
      createdAt: now,
      updatedAt: now,
    };

    this.change((documents) => [...documents, page]);

    return page;
  }

  /**
   * Met à jour le contenu de la page `id`.
   */
  updateContent(id: string, content: string): void {
    this.change((documents) =>
      documents.map((page) =>
        page.id === id ? { ...page, content, updatedAt: new Date().toISOString() } : page,
      ),
    );
  }

  /** Remplace toutes les pages (synchronisation entrante) et les enregistre. */
  async replaceAll(pages: DocumentPage[]): Promise<void> {
    if (this.statusState() === 'error' && this.unreadable === undefined) {
      await this.load();
    }
    if (this.statusState() === 'error') {
      if (this.unreadable === undefined) {
        throw new Error(this.errorState() ?? `${DOCUMENT_FILE} n'a pas pu être lu.`);
      }
      // On garde une copie du fichier abîmé : une partie est peut-être récupérable.
      if (this.unreadable.trim()) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        await this.storage.write(`document.abime-${stamp}.json`, this.unreadable, this.root);
      }
      this.unreadable = undefined;
      this.statusState.set('ready');
    }
    this.wasMissing = false;
    this.change(() => pages);
    await this.flush();
  }

  private getCurrentDocumentIdFromUrl(): string | null {
    const segments = this.router.url.split('/');

    const index = segments.indexOf('document');

    if (index !== -1 && segments[index + 1]) {
      return segments[index + 1];
    }

    return null;
  }
}

import { Component, computed, effect, inject, OnInit, untracked } from '@angular/core';
import { DocumentService } from '../../../core/services/document.service';
import { EditorComponent } from '../../editor/editor';
import { FormsModule } from '@angular/forms';
import { StorageService } from '../../../core/services/storage.service';
import { Router } from '@angular/router';
import { PopupService } from '../../../core/services/popup/popup';

@Component({
  selector: 'app-document-manager',
  standalone: true,
  imports: [EditorComponent, FormsModule],
  templateUrl: './document-manager.html',
  styleUrl: './document-manager.scss',
})
export class DocumentManagerComponent implements OnInit {
  private readonly service = inject(DocumentService);
  private readonly storage = inject(StorageService);
  private modal = inject(PopupService);
  private readonly router = inject(Router);

  readonly status = this.service.status;
  readonly error = this.service.error;
  /** Page affichée ; absente si elle n'existe pas, pour ne rien laisser saisir dans le vide. */
  readonly pageId = computed(() => this.service.documents()[0]?.id);

  private readonly pageMissing = computed(() => this.service.documents().length === 0);

  constructor() {
    // Choisit la page à afficher dès que les documents sont chargés, et à nouveau si la page
    // affichée disparaît (changement de projet, synchronisation entrante).
    effect(() => {
      this.pageMissing();
      if (this.status() === 'ready') {
        untracked(() => this.service.refreshRootPage());
      }
    });
  }

  /** Chemin de la racine jusqu'à la page affichée, en remontant les `parentId`. */
  readonly breadcrumb = computed(() => {
    const pages = this.service.allPages();
    const trail: { id: string; title: string }[] = [];
    const seen = new Set<string>();
    let page = pages.find((item) => item.id === this.service.currentPageId());
    while (page && !seen.has(page.id)) {
      seen.add(page.id);
      trail.unshift({ id: page.id, title: this.service.pageTitle(page) || 'Sans titre' });
      const parentId: string | null = page.parentId;
      page = parentId ? pages.find((item) => item.id === parentId) : undefined;
    }
    return trail;
  });

  async openPage(id: string): Promise<void> {
    await this.router.navigate(['/document', id]);
    this.service.setCurrentPageId(id);
  }

  content = computed(() => {
    const pages = this.service.documents();
    if (pages.length < 1) {
      return '<p></p>';
    } else if (pages.length == 1) {
      return pages[0].content;
    } else {
      throw new Error('page en double');
    }
  });

  ngOnInit() {
    if (!this.storage.getRoot()) {
      this.modal.openPopup();
    }
  }

  retry(): void {
    void this.service.load();
  }

  onContentChange(pageId: string, content: unknown): void {
    if (typeof content === 'string') {
      this.service.updateContent(pageId, content);
    }
  }
}

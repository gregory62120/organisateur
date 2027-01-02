import { Dialog, DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, inject, Injector, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { Choices, Conflict, Side } from '../../core/models/merge';
import { differences, itemName, modifiedAt } from '../../core/models/merge-labels';
import { formatMoment } from '../../core/models/moment';
import type { SyncReview } from '../../core/services/github-sync.service';
import { DOCUMENT_FILE, DocumentService } from '../../core/services/document.service';
import { DocumentPage } from '../../features/tiptap/src/models/document-page.model';
import { ProjectDataService } from '../../core/services/project-data.service';

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Fait choisir ce qu'il faut garder ; `undefined` si l'utilisateur annule. */
export async function openSyncDialog(
  injector: Injector,
  review: SyncReview,
): Promise<Choices | undefined> {
  const ref = injector.get(Dialog).open<Choices | undefined>(SyncDialogComponent, {
    data: review,
    panelClass: 'tf-dialog-panel',
    maxWidth: '96vw',
    maxHeight: '94vh',
    ariaLabelledBy: 'sync-title',
  });
  return firstValueFrom(ref.closed);
}

@Component({
  selector: 'app-sync-dialog',
  standalone: true,
  templateUrl: './sync-dialog.html',
  styleUrls: [
    '../../features/kanban/components/task-dialog/task-dialog.scss',
    './sync-dialog.scss',
  ],
})
export class SyncDialogComponent {
  private readonly dialogRef = inject<DialogRef<Choices | undefined>>(DialogRef);

  private readonly files = inject(ProjectDataService);

  private readonly documents = inject(DocumentService);

  readonly review = inject<SyncReview>(DIALOG_DATA);

  readonly remoteDate = formatMoment(this.review.remoteDate).toLowerCase();

  readonly merged = [
    this.review.received.length ? `De GitHub : ${this.review.received.join(', ')}.` : '',
    this.review.sent.length ? `D’ici : ${this.review.sent.join(', ')}.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  readonly deletions = this.review.deletions.map((deletion) => ({
    ...deletion,
    what: this.files.count(deletion.path, deletion.count),
    where: deletion.side === 'local' ? 'sur cet appareil' : 'sur GitHub',
  }));

  readonly conflicts = this.review.conflicts.map((conflict) => {
    const file = this.files.file(conflict.path);
    const page = conflict.path === DOCUMENT_FILE && (conflict.local ?? conflict.remote);
    const name = page
      ? this.documents.pageTitle(page as unknown as DocumentPage)
      : itemName(conflict);
    return {
      id: conflict.id,
      icon: file.icon,
      title: capitalize(file.one) + (name ? ` « ${name} »` : ''),
      sides: (['local', 'remote'] as const).map((side) => this.card(conflict, side)),
    };
  });

  readonly choices = signal<Choices>(this.suggestions());

  choose(id: string, choice: Side | 'delete') {
    this.choices.update((choices) => ({ ...choices, [id]: choice }));
  }

  /** Même réponse pour tous les éléments modifiés des deux côtés ; sans côté, la proposition de départ. */
  chooseAll(side?: Side) {
    const suggested = this.suggestions();
    this.choices.update((choices) => ({
      ...choices,
      ...Object.fromEntries(this.conflicts.map(({ id }) => [id, side ?? suggested[id]])),
    }));
  }

  confirm() {
    this.dialogRef.close(this.choices());
  }

  close() {
    this.dialogRef.close(undefined);
  }

  private card(conflict: Conflict, side: Side) {
    const other = side === 'local' ? conflict.remote : conflict.local;
    return {
      side,
      who: side === 'local' ? 'Cet appareil' : 'GitHub',
      when: modifiedAt(conflict, side),
      // Si un côté a supprimé l'élément, il n'y a pas de détail à comparer.
      status: !conflict[side] ? 'Supprimé' : !other ? 'Gardé, avec ses modifications' : '',
      lines: differences(conflict).map((d) => ({ label: d.label, ...d[side] })),
    };
  }

  private suggestions(): Choices {
    return Object.fromEntries([
      // « local » : on garde ce qui a disparu.
      ...this.review.deletions.map(({ id }) => [id, 'local']),
      ...this.review.conflicts.map(({ id, suggested }) => [id, suggested]),
    ]);
  }
}

import { Dialog } from '@angular/cdk/dialog';
import { Component, inject, signal } from '@angular/core';

import { formatMoment } from '../../../core/models/moment';
import {
  Backup,
  BackupReason,
  BackupService,
  MAX_BACKUPS,
} from '../../../core/services/backup.service';
import { DOCUMENT_FILE } from '../../../core/services/document.service';
import { ProjectDataService } from '../../../core/services/project-data.service';
import { StorageService } from '../../../core/services/storage.service';
import { TASKS_FILE } from '../../../core/services/task.service';
import { RestoreDialogComponent } from '../restore-dialog/restore-dialog';

const REASONS: Record<BackupReason, { label: string; icon: string }> = {
  open: { label: 'À l’ouverture du projet', icon: 'folder_open' },
  sync: { label: 'Avant une synchronisation', icon: 'cloud_download' },
  restore: { label: 'Avant une restauration', icon: 'history' },
  manual: { label: 'Faite à la main', icon: 'back_hand' },
};

/** Liste des copies de sauvegarde du projet. */
@Component({
  selector: 'app-backups',
  standalone: true,
  templateUrl: './backups.html',
  styleUrl: './backups.scss',
})
export class BackupsComponent {
  readonly service = inject(BackupService);

  readonly isOpen = inject(StorageService).isOpen;

  private readonly data = inject(ProjectDataService);

  private readonly dialog = inject(Dialog);

  readonly max = MAX_BACKUPS;

  readonly reasons = REASONS;

  readonly moment = formatMoment;

  readonly message = signal('');

  details({ counts, size }: Backup): string {
    const count = (path: string) =>
      counts[path] === null ? `${path} illisible` : this.data.count(path, counts[path] ?? 0);
    const weight =
      size < 100_000
        ? `${Math.ceil(size / 1000)} Ko`
        : `${(size / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`;
    return [count(TASKS_FILE), count(DOCUMENT_FILE), weight].join(' · ');
  }

  async create() {
    this.message.set('');
    try {
      const done = await this.service.create('manual');
      this.message.set(
        done
          ? 'Copie faite.'
          : 'Rien n’a changé depuis la dernière copie : pas besoin d’une autre.',
      );
    } catch {
      // L'erreur est affichée par la carte.
    }
  }

  restore(backup: Backup) {
    this.message.set('');
    this.dialog
      .open<boolean>(RestoreDialogComponent, {
        data: backup,
        panelClass: 'tf-dialog-panel',
        maxWidth: '96vw',
        maxHeight: '94vh',
        ariaLabelledBy: 'restore-title',
      })
      .closed.subscribe((done) => {
        if (done) {
          this.message.set('Copie restaurée. L’état précédent est en haut de la liste.');
        }
      });
  }
}

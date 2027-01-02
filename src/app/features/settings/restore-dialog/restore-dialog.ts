import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject, signal } from '@angular/core';

import { formatMoment } from '../../../core/models/moment';
import { CONTRACT_FILE } from '../../../core/services/timesheet.service';
import { Backup, BackupService } from '../../../core/services/backup.service';
import {
  DataGroup,
  GROUP_LABELS,
  ProjectDataService,
} from '../../../core/services/project-data.service';

const ORDER: DataGroup[] = ['documents', 'tasks', 'events', 'hours', 'others'];

/** Choix de ce qu'il faut remettre d'une copie. Se ferme avec `true` une fois la restauration faite. */
@Component({
  selector: 'app-restore-dialog',
  standalone: true,
  templateUrl: './restore-dialog.html',
  styleUrls: ['../../kanban/components/task-dialog/task-dialog.scss', './restore-dialog.scss'],
})
export class RestoreDialogComponent {
  private readonly dialogRef = inject<DialogRef<boolean | undefined>>(DialogRef);

  private readonly data = inject(ProjectDataService);

  private readonly backups = inject(BackupService);

  readonly backup = inject<Backup>(DIALOG_DATA);

  readonly date = formatMoment(this.backup.date).toLowerCase();

  readonly rows = ORDER.map((group) => {
    const files = this.data.files.filter((file) => file.group === group);
    const copied = files.filter(({ path }) => path in this.backup.counts);
    const broken = copied.some(({ path }) => this.backup.counts[path] === null);
    // La durée contractuelle existe toujours, même par défaut : elle n'est pas comptée.
    const counted = files.filter(({ path }) => path !== CONTRACT_FILE);
    const now = counted.reduce((n, { source }) => n + source.items().length, 0);
    const then = counted.reduce((n, { path }) => n + (this.backup.counts[path] ?? 0), 0);
    const unreadable = files.some(({ source }) => source.unreadable);
    const unit = (n: number) => (files.length === 1 ? this.data.count(files[0].path, n) : `${n}`);
    return {
      group,
      label: GROUP_LABELS[group],
      paths: copied.map(({ path }) => path),
      now: unreadable ? 'Illisible' : unit(now),
      then: broken ? 'Illisible' : copied.length ? unit(then) : '—',
      disabled: broken || !copied.length,
      /** Il manque visiblement des données : proposé d'office. */
      lost: unreadable || now < then / 2,
    };
  });

  readonly selected = signal<ReadonlySet<DataGroup>>(
    new Set(this.rows.filter((row) => row.lost && !row.disabled).map((row) => row.group)),
  );

  readonly action = computed(() => {
    const chosen = [...this.selected()];
    return chosen.length === 1
      ? `Restaurer : ${GROUP_LABELS[chosen[0]].toLowerCase()}`
      : 'Restaurer';
  });

  readonly busy = signal(false);

  readonly error = signal('');

  toggle(group: DataGroup) {
    this.selected.update((current) => {
      const next = new Set(current);
      if (!next.delete(group)) {
        next.add(group);
      }
      return next;
    });
  }

  async restore() {
    const paths = this.rows
      .filter((row) => this.selected().has(row.group))
      .flatMap((row) => row.paths);
    this.busy.set(true);
    this.error.set('');
    this.dialogRef.disableClose = true;
    try {
      await this.backups.restore(this.backup, paths);
      this.dialogRef.close(true);
    } catch (error) {
      this.error.set(
        `La restauration a échoué : ${error instanceof Error ? error.message : error}`,
      );
    } finally {
      this.busy.set(false);
      this.dialogRef.disableClose = false;
    }
  }

  close() {
    this.dialogRef.close(undefined);
  }
}

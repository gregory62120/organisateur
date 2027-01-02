import { Component, computed, inject, signal } from '@angular/core';
import { formatMoment } from '../../models/moment';
import { PopupService } from '../../services/popup/popup';
import { StorageService } from '../../services/storage.service';

@Component({
  selector: 'app-popup',
  imports: [],
  templateUrl: './popup.html',
  styleUrl: './popup.scss',
})
export class Popup {
  private storage = inject(StorageService);
  private popupService = inject(PopupService);

  readonly recent = this.storage.recent;

  readonly date = computed(() => formatMoment(this.recent()?.date).toLowerCase());

  readonly error = this.storage.reopenError;

  readonly busy = signal(false);

  reopen() {
    return this.run(() => this.storage.reopen());
  }

  openProject() {
    return this.run(() => this.storage.openProject());
  }

  close() {
    this.popupService.closePopup();
  }

  private async run(action: () => Promise<void>) {
    this.busy.set(true);
    try {
      await action();
      this.close();
    } catch {
      // Choix du dossier annulé, ou réouverture impossible (raison affichée) : la fenêtre reste.
    } finally {
      this.busy.set(false);
    }
  }
}

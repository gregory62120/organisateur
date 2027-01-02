import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { inject, Injectable } from '@angular/core';
import { Popup } from '../../components/popup/popup';

/** Fenêtre qui propose de reprendre le dernier projet, ou d'en ouvrir un. */
@Injectable({
  providedIn: 'root',
})
export class PopupService {
  private dialog = inject(Dialog);
  private dialogRef?: DialogRef<unknown, Popup>;

  openPopup() {
    if (this.dialogRef) {
      return;
    }
    const ref = this.dialog.open<unknown, unknown, Popup>(Popup, {
      panelClass: 'tf-dialog-panel',
      maxWidth: '94vw',
      maxHeight: '94vh',
      ariaLabelledBy: 'project-title',
    });
    this.dialogRef = ref;
    ref.closed.subscribe(() => (this.dialogRef = undefined));
  }

  closePopup() {
    this.dialogRef?.close();
  }

  isOpen(): boolean {
    return !!this.dialogRef;
  }
}

import { Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { BackupService } from '../../core/services/backup.service';
import { LayoutService } from '../../core/services/layout.service';
import { SubBoardService } from '../../core/services/sub-board.service';
import { SummaryService } from '../../core/services/summary.service';
import { MusicPlanService } from '../../core/services/music-plan.service';
import { MusicService } from '../../core/services/music.service';
import { DocumentService } from '../../core/services/document.service';
import { EventService } from '../../core/services/event.service';
import { StorageService } from '../../core/services/storage.service';
import { TaskService } from '../../core/services/task.service';
import { MusicMiniPlayerComponent } from '../../shared/music/music-mini-player/music-mini-player';
import { Sidebar } from '../sidebar/sidebar';

@Component({
  selector: 'app-main-layout',
  imports: [RouterOutlet, Sidebar, MusicMiniPlayerComponent],
  templateUrl: './main-layout.html',
  styleUrl: './main-layout.scss',
})
export class MainLayout {
  readonly storage = inject(StorageService);

  readonly layout = inject(LayoutService);

  private readonly taskService = inject(TaskService);

  private readonly documentService = inject(DocumentService);

  private readonly eventService = inject(EventService);

  private readonly musicService = inject(MusicService);

  private readonly musicPlanService = inject(MusicPlanService);

  private readonly summaryService = inject(SummaryService);

  private readonly subBoardService = inject(SubBoardService);

  private readonly backupService = inject(BackupService);

  /** Première erreur de lecture / écriture, qu'elle vienne de document.json, tasks.json, events.json, music.json, music-plan.json ou summaries.json. */
  readonly error = computed(
    () =>
      this.documentService.error() ??
      this.taskService.error() ??
      this.eventService.error() ??
      this.musicService.error() ??
      this.musicPlanService.error() ??
      this.summaryService.error() ??
      this.subBoardService.error() ??
      this.backupService.error(),
  );

  readonly saving = computed(
    () =>
      this.documentService.saving() ||
      this.taskService.saving() ||
      this.eventService.saving() ||
      this.musicService.saving() ||
      this.musicPlanService.saving() ||
      this.summaryService.saving() ||
      this.subBoardService.saving(),
  );

  constructor() {
    void this.offerRecentProject();
  }

  /** Rouvre le dernier projet, ou propose de le reprendre si le navigateur demande un clic. */
  private async offerRecentProject(): Promise<void> {
    await this.storage.start();
    if (this.storage.recent()) {
      await this.storage.requireProject();
    }
  }

  async openProject(): Promise<void> {
    try {
      await this.storage.openProject();
    } catch {
      // Sélection de dossier annulée par l'utilisateur.
    }
  }
}

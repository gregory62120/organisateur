import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';

import { SettingsService } from '../../core/services/settings.service';
import { Sidebar } from './sidebar';

describe('Sidebar', () => {
  let component: Sidebar;
  let fixture: ComponentFixture<Sidebar>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Sidebar],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(Sidebar);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('pose l’onglet sur le lien actif, et le retire quand aucun lien n’est actif', () => {
    const el = fixture.nativeElement as HTMLElement;
    expect(component.tab()).toBeNull();

    const link = el.querySelector<HTMLElement>('a[href="/gantt"]')!;
    Object.defineProperties(link, { offsetTop: { value: 240 }, offsetHeight: { value: 44 } });
    link.classList.add('active');
    component.placeTab();
    expect(component.tab()).toEqual({ top: 240, height: 44 });
    expect(component.animated()).toBe(false);

    link.classList.remove('active');
    component.placeTab();
    expect(component.tab()).toBeNull();
  });

  it('fait glisser l’onglet d’une page à l’autre sans le retirer entre les deux', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Sidebar],
      providers: [provideRouter([{ path: '**', children: [] }])],
    });
    fixture = TestBed.createComponent(Sidebar);
    component = fixture.componentInstance;
    fixture.detectChanges();
    (fixture.nativeElement as HTMLElement)
      .querySelectorAll('nav a')
      .forEach((a, i) => Object.defineProperty(a, 'offsetTop', { value: i * 48 }));
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/dashboard');
    await fixture.whenStable();
    expect(component.tab()?.top).toBe(0);
    expect(component.animated()).toBe(false);

    await router.navigateByUrl('/calendar');
    await fixture.whenStable();
    expect(component.tab()?.top).toBe(96);
    expect(component.animated()).toBe(true);
  });

  describe('menu', () => {
    const enabled = signal(false);

    beforeEach(() => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [Sidebar],
        providers: [
          provideRouter([]),
          { provide: SettingsService, useValue: { reportsEnabled: enabled } },
        ],
      });
      fixture = TestBed.createComponent(Sidebar);
      component = fixture.componentInstance;
    });

    const labels = () => component.menu().map((item) => item.label);

    it('n’affiche pas Rapports tant que l’option est désactivée, mais toujours Paramètres', () => {
      enabled.set(false);

      expect(labels()).not.toContain('Rapports');
      expect(labels().at(-1)).toBe('Paramètres');
    });

    it('ajoute Rapports après Gantt quand l’option est activée, puis le retire', async () => {
      enabled.set(true);
      await fixture.whenStable();

      expect(labels()).toContain('Rapports');
      expect(labels().indexOf('Rapports')).toBe(labels().indexOf('Gantt') + 1);
      expect(component.menu().find((i) => i.label === 'Rapports')?.url).toBe('/reports');
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('a[href="/reports"]')).not.toBeNull();

      enabled.set(false);
      await fixture.whenStable();
      expect(el.querySelector('a[href="/reports"]')).toBeNull();
      expect(el.querySelector('a[href="/settings"]')).not.toBeNull();
    });
  });
});

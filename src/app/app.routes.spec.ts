import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, Routes } from '@angular/router';

import { routes } from './app.routes';
import { Sidebar } from './layout/sidebar/sidebar';

@Component({ template: '' })
class Page {}

/** Mêmes chemins et redirections, sans charger les vraies pages. */
const light = (list: Routes): Routes =>
  list.map((route) =>
    route.redirectTo
      ? route
      : route.children
        ? { path: route.path, children: light(route.children) }
        : { path: route.path, component: Page },
  );

describe('adresses', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter(light(routes))] }));

  it.each(['/', '/users', '/nimporte/quoi'])('%s mène au tableau de bord', async (url) => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    expect(router.url).toBe('/dashboard');
  });

  it('chaque entrée du menu mène à sa propre page', async () => {
    const router = TestBed.inject(Router);
    const menu = TestBed.createComponent(Sidebar).componentInstance.menu();
    // « Recherche » ouvre une fenêtre, pas une page.
    for (const { url } of menu.filter((item) => item.url !== '/search')) {
      await router.navigateByUrl(url);
      expect(router.url).toBe(url);
    }
  });
});

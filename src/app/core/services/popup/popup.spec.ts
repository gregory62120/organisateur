import { TestBed } from '@angular/core/testing';

import { PopupService } from './popup';

describe('Popup', () => {
  let service: PopupService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(PopupService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('ne s’ouvre qu’une fois, et peut se rouvrir après fermeture', () => {
    service.openPopup();
    service.openPopup();
    expect(document.querySelectorAll('app-popup')).toHaveLength(1);
    service.closePopup();
    expect(service.isOpen()).toBe(false);
    service.openPopup();
    expect(service.isOpen()).toBe(true);
    service.closePopup();
  });
});

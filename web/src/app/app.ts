import { Component, computed, effect, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from './auth.service';
import { DataService } from './data.service';
import { Icon } from './icon';
import { UploadService } from './upload.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon],
  template: `
    @if (!auth.available()) {
      <div class="gate">
        <div class="card">
          <h1>Receipts</h1>
          <p class="muted">No back end is configured here. Run the deployed site, or <code>npm start</code>, which proxies to it.</p>
        </div>
      </div>
    } @else if (!auth.signedIn()) {
      <div class="gate">
        <div class="card">
          <app-icon name="receipt" [size]="40" />
          <h1>Receipts</h1>
          <p class="muted">What you spend on groceries, and what it costs now.</p>
          <button class="btn primary" (click)="auth.login()">Sign in</button>
        </div>
      </div>
    } @else {
      <header class="top">
        <div class="top-inner">
          <a class="brand" routerLink="/"><app-icon name="receipt" [size]="22" /> Receipts</a>
          <nav class="tabs-desktop">
            @for (t of tabs; track t.path) {
              <a [routerLink]="t.path" routerLinkActive="on" [routerLinkActiveOptions]="{ exact: t.path === '/' }">{{ t.label }}</a>
            }
          </nav>
          <a class="btn primary add" routerLink="/add">
            <app-icon name="plus" [size]="18" /> <span class="add-label">Add receipts</span>
            @if (busy()) { <span class="badge">{{ busy() }}</span> }
          </a>
          <button class="btn ghost signout" (click)="auth.logout()" title="Sign out {{ auth.email() }}"><app-icon name="logout" [size]="18" /></button>
        </div>
      </header>
      <main>
        @if (data.error(); as error) {
          <div class="page"><div class="card error">{{ error }} <button class="btn" (click)="data.load(true)">Try again</button></div></div>
        }
        <router-outlet />
      </main>
      <nav class="tabs-mobile">
        @for (t of tabs; track t.path) {
          <a [routerLink]="t.path" routerLinkActive="on" [routerLinkActiveOptions]="{ exact: t.path === '/' }">
            <app-icon [name]="t.icon" [size]="22" />
            <span>{{ t.label }}</span>
          </a>
        }
      </nav>
    }
  `,
  styles: `
    .gate { min-height: 100dvh; display: grid; place-items: center; padding: 20px; }
    .gate .card { max-width: 360px; text-align: center; display: grid; gap: 12px; justify-items: center; padding: 32px; color: var(--accent); }
    .gate h1, .gate p { color: var(--text); margin: 0; }
    .gate p { color: var(--text-2); }

    .top {
      position: sticky; top: 0; z-index: 10;
      background: color-mix(in srgb, var(--bg) 85%, transparent);
      backdrop-filter: saturate(180%) blur(12px);
      -webkit-backdrop-filter: saturate(180%) blur(12px);
      border-bottom: 1px solid var(--border);
      padding-top: env(safe-area-inset-top);
    }
    .top-inner { max-width: 1120px; margin: 0 auto; height: 60px; padding: 0 20px; display: flex; align-items: center; gap: 24px; }
    .brand { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 1.05rem; color: var(--text); }
    .brand app-icon { color: var(--accent); }
    .tabs-desktop { display: flex; gap: 4px; flex: 1; }
    .tabs-desktop a { padding: 7px 12px; border-radius: 9px; color: var(--text-2); font-weight: 550; }
    .tabs-desktop a:hover { color: var(--text); background: var(--surface-2); }
    .tabs-desktop a.on { color: var(--text); background: var(--surface-2); }
    .add { position: relative; }
    .badge {
      position: absolute; top: -6px; right: -6px; min-width: 20px; height: 20px; padding: 0 5px;
      border-radius: 10px; background: var(--up); color: #fff; font-size: 0.75rem; line-height: 20px;
    }
    .signout { width: 38px; padding: 0; color: var(--text-2); }
    .error { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: var(--up); }

    .tabs-mobile { display: none; }

    @media (max-width: 719px) {
      .top-inner { height: 54px; gap: 12px; padding: 0 16px; }
      .tabs-desktop { display: none; }
      .brand { flex: 1; }
      .add-label { display: none; }
      .add { width: 38px; padding: 0; }
      main { padding-bottom: calc(64px + env(safe-area-inset-bottom)); }
      .tabs-mobile {
        display: flex; position: fixed; inset: auto 0 0 0; z-index: 10;
        padding-bottom: env(safe-area-inset-bottom);
        background: color-mix(in srgb, var(--surface) 92%, transparent);
        backdrop-filter: saturate(180%) blur(12px);
        -webkit-backdrop-filter: saturate(180%) blur(12px);
        border-top: 1px solid var(--border);
      }
      .tabs-mobile a { flex: 1; height: 60px; display: grid; place-items: center; align-content: center; gap: 2px; color: var(--text-3); font-size: 0.72rem; font-weight: 600; }
      .tabs-mobile a.on { color: var(--accent); }
    }
  `,
})
export class App {
  readonly auth = inject(AuthService);
  readonly data = inject(DataService);
  private uploads = inject(UploadService);

  readonly tabs = [
    { path: '/', label: 'Spending', icon: 'chart' },
    { path: '/receipts', label: 'Receipts', icon: 'receipt' },
    { path: '/prices', label: 'Prices', icon: 'tag' },
  ] as const;

  /** Uploads still being worked on */
  readonly busy = computed(() => this.uploads.uploads().filter((u) => u.step !== 'done' && u.step !== 'error').length);

  constructor() {
    effect(() => {
      if (this.auth.signedIn()) this.data.load();
    });
  }
}

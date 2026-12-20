import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { money } from '../format';
import { Icon } from '../icon';
import { StatusChip } from '../status-chip';
import { UploadService, isPdf, type Upload } from '../upload.service';

@Component({
  selector: 'app-add',
  imports: [RouterLink, Icon, StatusChip],
  template: `
    <div class="page">
      <div class="page-head"><h1>Add receipts</h1></div>

      <label class="drop card" [class.over]="over()"
             (dragover)="$event.preventDefault(); over.set(true)" (dragleave)="over.set(false)" (drop)="drop($event)">
        <input type="file" accept="image/*,.heic,.heif,application/pdf,.pdf" multiple (change)="pick($event)" />
        <app-icon name="camera" [size]="34" />
        <strong>Take a photo or choose some photos or PDFs</strong>
        <span class="muted small">Or drop them here. One receipt per photo or PDF; photos flat and in good light. iPhone photos are fine as they are.</span>
      </label>

      @if (uploads.uploads().length) {
        <div class="card queue">
          @for (u of uploads.uploads(); track u.key) {
            <div class="row">
              <div class="thumb">@if (u.thumb) { <img [src]="u.thumb" alt="" /> } @else if (u.pdf) { <span class="pdf">PDF</span> }</div>
              <div class="grow">
                <div class="ellipsis">
                  @if (u.receipt?.store) { <strong>{{ u.receipt!.store }}</strong> <span class="num">{{ money(u.receipt!.total) }}</span> }
                  @else { {{ u.name }} }
                </div>
                <div class="muted small">{{ describe(u) }}</div>
              </div>
              @switch (u.step) {
                @case ('done') {
                  @if (u.alreadyHave) { <span class="chip">Already added</span> }
                  @else if (u.status) { <app-status-chip [status]="u.status" /> }
                  @if (u.receiptId) { <a class="btn" [routerLink]="['/receipts', u.receiptId]">Open</a> }
                }
                @case ('error') { <span class="chip bad">Failed</span> }
                @default { <app-icon name="spinner" [size]="20" class="spin" /> }
              }
            </div>
          }
          <div class="foot">
            <button class="btn ghost" (click)="uploads.clearFinished()">Clear finished</button>
          </div>
        </div>
      }
    </div>
  `,
  styles: `
    .drop {
      position: relative; display: grid; justify-items: center; gap: 6px; text-align: center;
      padding: 40px 20px; border: 2px dashed var(--border); cursor: pointer; color: var(--accent);
      transition: border-color 0.15s, background 0.15s;
    }
    .drop strong { color: var(--text); font-size: 1.05rem; }
    .drop:hover, .drop.over { border-color: var(--accent); background: var(--accent-soft); }
    .drop input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .queue { margin-top: 16px; padding: 6px 16px; }
    .row { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--border); }
    .thumb { width: 44px; height: 56px; border-radius: 6px; overflow: hidden; background: var(--surface-2); flex: none; }
    .thumb img { width: 100%; height: 100%; object-fit: cover; }
    .thumb .pdf { display: grid; place-items: center; height: 100%; font-size: 11px; font-weight: 650; color: var(--text-2); }
    .spin { color: var(--accent); }
    .foot { display: flex; justify-content: flex-end; padding: 8px 0; }
  `,
})
export class Add {
  readonly uploads = inject(UploadService);
  readonly over = signal(false);
  protected readonly money = money;

  pick(e: Event) {
    const input = e.target as HTMLInputElement;
    if (input.files?.length) this.uploads.add([...input.files]);
    input.value = '';
  }

  drop(e: DragEvent) {
    e.preventDefault();
    this.over.set(false);
    const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name) || isPdf(f));
    if (files.length) this.uploads.add(files);
  }

  describe(u: Upload) {
    switch (u.step) {
      case 'preparing': return u.pdf ? 'Preparing' : 'Preparing the photo';
      case 'uploading': return 'Uploading';
      case 'reading': return 'Reading the receipt…';
      case 'error': return u.error ?? 'Something went wrong';
      case 'done':
        if (u.alreadyHave) return u.pdf ? 'This PDF was added before' : 'This photo was added before';
        if (u.status === 'duplicate') return 'The same receipt is already here, from another file';
        if (u.status === 'failed') return u.error ?? 'Could not be read';
        if (u.status === 'review') return u.receipt?.issues[0] ?? 'Something does not add up';
        return `${u.receipt?.lines.filter((l) => l.kind === 'item').length ?? 0} lines read`;
    }
  }
}

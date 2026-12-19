import { Component, computed, input } from '@angular/core';
import { Icon } from './icon';
import type { ReceiptStatus } from './models';

const LOOK: Record<ReceiptStatus, { label: string; cls: string; icon: string }> = {
  uploading: { label: 'Upload unfinished', cls: 'warn', icon: 'alert' },
  processing: { label: 'Reading', cls: 'info', icon: 'spinner' },
  ready: { label: 'Ready', cls: '', icon: 'check' },
  review: { label: 'Check it', cls: 'warn', icon: 'alert' },
  duplicate: { label: 'Already have it', cls: '', icon: 'copy' },
  failed: { label: 'Could not read', cls: 'bad', icon: 'alert' },
};

@Component({
  selector: 'app-status-chip',
  imports: [Icon],
  template: `<span class="chip {{ look().cls }}"><app-icon [name]="look().icon" [size]="13" /> {{ look().label }}</span>`,
})
export class StatusChip {
  readonly status = input.required<ReceiptStatus>();
  readonly look = computed(() => LOOK[this.status()]);
}

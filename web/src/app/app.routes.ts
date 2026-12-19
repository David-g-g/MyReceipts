import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./pages/overview').then((m) => m.Overview), title: 'Spending · Receipts' },
  { path: 'receipts', loadComponent: () => import('./pages/receipt-list').then((m) => m.ReceiptList), title: 'Receipts' },
  { path: 'receipts/:id', loadComponent: () => import('./pages/receipt-detail').then((m) => m.ReceiptDetail), title: 'Receipt · Receipts' },
  { path: 'prices', loadComponent: () => import('./pages/price-list').then((m) => m.PriceList), title: 'Prices · Receipts' },
  { path: 'prices/:id', loadComponent: () => import('./pages/product-detail').then((m) => m.ProductDetail), title: 'Product · Receipts' },
  { path: 'add', loadComponent: () => import('./pages/add').then((m) => m.Add), title: 'Add receipts · Receipts' },
  { path: '**', redirectTo: '' },
];

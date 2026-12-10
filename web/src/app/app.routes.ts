import { inject } from '@angular/core'
import type { Routes } from '@angular/router'
import { Session } from './services/session'
import { Shell } from './shell'

export const routes: Routes = [
  {
    path: 'login',
    canMatch: [() => !inject(Session).state().authenticated],
    loadComponent: () => import('./routes/login'),
  },
  {
    path: '',
    canMatch: [() => inject(Session).state().authenticated],
    component: Shell,
    children: [
      { path: 'wallets', loadComponent: () => import('./routes/wallets') },
      { path: 'wallets/:id', loadComponent: () => import('./routes/wallet') },
      {
        path: 'fiat',
        canMatch: [() => inject(Session).state().fiat],
        loadComponent: () => import('./routes/fiat'),
      },
      {
        path: 'fiat/prices',
        canMatch: [() => inject(Session).state().fiat],
        loadComponent: () => import('./routes/prices'),
      },
      { path: 'settings/prices', redirectTo: 'fiat/prices' },
      { path: 'settings', loadComponent: () => import('./routes/settings') },
      { path: '**', redirectTo: 'wallets' },
    ],
  },
  { path: '**', redirectTo: 'login' },
]

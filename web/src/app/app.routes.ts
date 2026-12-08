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
      { path: 'settings', loadComponent: () => import('./routes/settings') },
      {
        path: 'settings/prices',
        loadComponent: () => import('./routes/prices'),
      },
      { path: '**', redirectTo: 'wallets' },
    ],
  },
  { path: '**', redirectTo: 'login' },
]

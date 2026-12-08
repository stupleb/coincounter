import { inject, Injectable, signal } from '@angular/core'
import { Router } from '@angular/router'
import type { Session as State } from '../../../../shared/api'
import { Api } from './api'

@Injectable({ providedIn: 'root' })
export class Session {
  private readonly api = inject(Api)
  private readonly router = inject(Router)

  readonly state = signal<State>({ configured: true, authenticated: false })

  async load() {
    this.state.set(await this.api.session().catch(() => this.state()))
  }

  async login(password: string) {
    this.state.set(await this.api.login(password))
    await this.router.navigateByUrl('/wallets')
  }

  async logout() {
    this.state.set(await this.api.logout())
    await this.router.navigateByUrl('/login')
  }

  async expired() {
    this.state.update(state => ({ ...state, authenticated: false }))
    await this.router.navigateByUrl('/login')
  }
}

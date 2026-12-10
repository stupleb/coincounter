import { computed, DOCUMENT, inject, Injectable, signal } from '@angular/core'
import { Router } from '@angular/router'
import { WA_LOCAL_STORAGE } from '@ng-web-apis/common'
import { fromEvent, interval, merge, throttleTime } from 'rxjs'
import type { Session as State } from '../../../../shared/api'
import { Api } from './api'

// The last input in any tab of this browser.
const ACTIVITY = 'coincounter.activity'
const INPUT = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

@Injectable({ providedIn: 'root' })
export class Session {
  private readonly api = inject(Api)
  private readonly router = inject(Router)
  private readonly storage = inject(WA_LOCAL_STORAGE)
  private readonly document = inject(DOCUMENT)
  private last = Date.now()

  readonly state = signal<State>({
    configured: true,
    authenticated: false,
    idleMinutes: 0,
    fiat: false,
    mempool: [],
  })
  // The user's own Mempool, at the address most like the one this page was opened at.
  readonly mempool = computed(() => {
    const { hostname, protocol } = this.document.location
    const urls = this.state().mempool.map(url => new URL(url))
    const onion = (url: URL) =>
      url.hostname.endsWith('.onion') === hostname.endsWith('.onion')
    const found =
      urls.find(url => url.hostname === hostname) ??
      urls.find(url => onion(url) && url.protocol === protocol) ??
      urls.find(onion)

    return found?.href.replace(/\/$/, '') ?? null
  })
  // The idle minutes that signed this browser out, until the next sign-in.
  readonly idledOut = signal(0)

  private readonly input = merge(
    ...INPUT.map(type =>
      fromEvent(this.document, type, { capture: true, passive: true }),
    ),
  )
    .pipe(throttleTime(5_000))
    .subscribe(() => this.active())
  private readonly idle = interval(15_000).subscribe(() => {
    const { authenticated, idleMinutes } = this.state()
    const last = Math.max(
      this.last,
      Number(this.storage?.getItem(ACTIVITY)) || 0,
    )

    if (
      authenticated &&
      idleMinutes &&
      Date.now() - last > idleMinutes * 60_000
    ) {
      void this.logout(idleMinutes)
    }
  })

  async load() {
    this.active()
    this.state.set(await this.api.session().catch(() => this.state()))
  }

  async login(password: string) {
    this.active()
    this.state.set(await this.api.login(password))
    this.idledOut.set(0)
    await this.router.navigateByUrl('/wallets')
  }

  async logout(idled = 0) {
    this.state.set(await this.api.logout())
    this.idledOut.set(idled)
    await this.router.navigateByUrl('/login')
  }

  async expired() {
    this.state.update(state => ({ ...state, authenticated: false }))
    await this.router.navigateByUrl('/login')
  }

  private active() {
    this.last = Date.now()
    this.storage?.setItem(ACTIVITY, String(this.last))
  }
}

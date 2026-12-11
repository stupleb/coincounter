import { Component, DOCUMENT, inject } from '@angular/core'
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router'
import { TuiButton, TuiIcon, TuiNotification, TuiTitle } from '@taiga-ui/core'
import { TuiTabs } from '@taiga-ui/kit'
import { TuiNavigation } from '@taiga-ui/layout'
import { ActivityBell } from './components/activity'
import { i18nPipe } from './i18n/i18n'
import { Api } from './services/api'
import { Display } from './services/display'
import { Session } from './services/session'

@Component({
  imports: [
    ActivityBell,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    TuiButton,
    TuiIcon,
    TuiNavigation,
    TuiNotification,
    TuiTabs,
    TuiTitle,
    i18nPipe,
  ],
  template: `
    <header tuiNavigationHeader>
      <a tuiNavigationLogo routerLink="/wallets" aria-label="CoinCounter">
        <tui-icon icon="@tui.coins" />
        <b>CoinCounter</b>
      </a>
      <tui-tabs>
        <a tuiTab routerLink="/wallets" routerLinkActive>
          {{ 'Wallets' | i18n }}
        </a>
        @if (session.state().fiat) {
          <a tuiTab routerLink="/fiat" routerLinkActive>
            {{ 'Fiat' | i18n }}
          </a>
        }
        <a tuiTab routerLink="/settings" routerLinkActive>
          {{ 'Settings' | i18n }}
        </a>
      </tui-tabs>
      <app-activity />
      <button
        tuiIconButton
        appearance="flat-grayscale"
        type="button"
        [iconStart]="display.hidden() ? '@tui.eye-off' : '@tui.eye'"
        (click)="display.hidden.set(!display.hidden())"
      >
        {{
          (display.hidden() ? 'Show private details' : 'Hide private details')
            | i18n
        }}
      </button>
      <button
        tuiIconButton
        appearance="flat-grayscale"
        type="button"
        iconStart="@tui.log-out"
        (click)="session.logout()"
      >
        {{ 'Sign out' | i18n }}
      </button>
    </header>
    <main>
      @if (api.updated()) {
        <div tuiNotification appearance="info">
          <div tuiTitle>
            {{ 'CoinCounter was updated' | i18n }}
            <div tuiSubtitle>
              {{ 'Reload the page to use the new version.' | i18n }}
            </div>
            <div>
              <button
                tuiButton
                appearance="primary"
                size="s"
                type="button"
                (click)="location.reload()"
              >
                {{ 'Reload' | i18n }}
              </button>
            </div>
          </div>
        </div>
      }
      <router-outlet />
    </main>
  `,
  styles: `
    [tuiNavigationLogo] {
      color: var(--cc-amber);
      text-decoration: none;
    }

    tui-tabs {
      flex: 1;
    }

    :host-context(tui-root._mobile) [tuiNavigationLogo] {
      display: none;
    }

    main {
      inline-size: min(100% - 2rem, 48rem);
      margin: 1.5rem auto 4rem;
    }
  `,
})
export class Shell {
  protected readonly api = inject(Api)
  protected readonly location = inject(DOCUMENT).location
  protected readonly display = inject(Display)
  protected readonly session = inject(Session)
}

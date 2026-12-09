import { Component, inject } from '@angular/core'
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router'
import { TuiButton, TuiIcon } from '@taiga-ui/core'
import { TuiTabs } from '@taiga-ui/kit'
import { TuiNavigation } from '@taiga-ui/layout'
import { ActivityBell } from './components/activity'
import { i18nPipe } from './i18n/i18n'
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
    TuiTabs,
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
        {{ (display.hidden() ? 'Show amounts' : 'Hide amounts') | i18n }}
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
    <main><router-outlet /></main>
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
  protected readonly display = inject(Display)
  protected readonly session = inject(Session)
}

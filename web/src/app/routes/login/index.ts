import { Component, inject, linkedSignal, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import { TuiAutoFocus } from '@taiga-ui/cdk'
import {
  TuiButton,
  TuiIcon,
  TuiInput,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading, TuiPassword } from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'
import { I18n, i18nPipe } from '../../i18n/i18n'
import { Session } from '../../services/session'
import { idleTime } from '../../utils/idle'

@Component({
  imports: [
    FormsModule,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiNotification,
    TuiPassword,
    TuiTitle,
    i18nPipe,
  ],
  template: `
    <form
      tuiCardLarge
      appearance="floating"
      tuiForm="m"
      (submit.prevent)="submit()"
    >
      <header tuiHeader>
        <h1 tuiTitle class="g-headline">CoinCounter</h1>
      </header>
      @if (!session.state().configured) {
        <div tuiNotification appearance="warning">
          {{
            'No password is set yet. On StartOS, run the Set Password action; elsewhere, run npm run password where CoinCounter is installed.'
              | i18n
          }}
        </div>
      }
      <tui-textfield>
        <label tuiLabel>{{ 'Password' | i18n }}</label>
        <input
          tuiInput
          type="password"
          name="password"
          autocomplete="current-password"
          [tuiAutoFocus]="!mobile"
          [(ngModel)]="password"
        />
        <tui-icon tuiPassword />
      </tui-textfield>
      @if (error()) {
        <div tuiNotification appearance="negative">{{ error() }}</div>
      } @else if (session.idledOut(); as minutes) {
        <div tuiNotification appearance="info">
          {{
            'Signed out after {time} without activity.'
              | i18n: { time: idleTime(minutes) }
          }}
        </div>
      }
      <footer>
        <button tuiButton [loading]="busy()">{{ 'Sign in' | i18n }}</button>
      </footer>
    </form>
  `,
  styles: `
    :host {
      display: grid;
      place-items: center;
      min-block-size: 100%;
      padding: 1rem;
      box-sizing: border-box;
    }

    form {
      inline-size: min(100%, 24rem);
    }
  `,
})
export default class Login {
  private readonly i18n = inject(I18n)

  protected readonly session = inject(Session)
  protected readonly idleTime = (minutes: number) =>
    idleTime(this.i18n, minutes)
  protected readonly mobile = inject(WA_IS_MOBILE)
  protected readonly password = signal('')
  protected readonly busy = signal(false)
  protected readonly error = linkedSignal<string, string>({
    source: this.password,
    computation: () => '',
  })

  protected async submit() {
    this.busy.set(true)

    try {
      await this.session.login(this.password())
    } catch (error) {
      this.error.set(this.i18n.explain(error))
    } finally {
      this.busy.set(false)
    }
  }
}

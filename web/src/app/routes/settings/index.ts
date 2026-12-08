import {
  Component,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import { RouterLink } from '@angular/router'
import {
  TuiButton,
  TuiCell,
  TuiCheckbox,
  TuiDialogService,
  TuiInput,
  TuiLabel,
  TuiLoader,
  TuiNotification,
  TuiNotificationService,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading, TuiSegmented, TuiSwitch } from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'
import {
  CURRENCIES,
  type Currency,
  type ElectrumCheck,
  type SettingsPage,
} from '../../../../../shared/api'
import { I18n, i18nPipe } from '../../i18n/i18n'
import { Actions } from '../../services/actions'
import { Api } from '../../services/api'
import { Display } from '../../services/display'
import { escape } from '../../utils/html'
import { IMPORT_DIALOG } from './import-dialog'

@Component({
  imports: [
    FormsModule,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiCell,
    TuiCheckbox,
    TuiForm,
    TuiHeader,
    TuiInput,
    TuiLabel,
    TuiLoader,
    TuiNotification,
    TuiSegmented,
    TuiSwitch,
    TuiTitle,
    i18nPipe,
  ],
  template: `
    <header tuiHeader>
      <h1 tuiTitle>{{ 'Settings' | i18n }}</h1>
    </header>
    <section tuiCardLarge appearance="floating" tuiForm="m">
      <header tuiHeader="h6">
        <hgroup tuiTitle>
          <h2>{{ 'Prices' | i18n }}</h2>
          <p tuiSubtitle>
            {{
              'This server fetches prices from exchanges. While this is off, it makes no outside requests.'
                | i18n
            }}
          </p>
        </hgroup>
      </header>
      @if (settings.value(); as settings) {
        <label tuiLabel>
          <input
            type="checkbox"
            tuiSwitch
            [ngModel]="settings.fiat"
            (ngModelChange)="save({ ...settings, fiat: $event })"
          />
          {{ 'Show the value in fiat currencies' | i18n }}
        </label>
        <fieldset>
          <legend>{{ 'Currencies' | i18n }}</legend>
          @for (code of currencies; track code) {
            <label tuiLabel>
              <input
                type="checkbox"
                tuiCheckbox
                [disabled]="!settings.fiat"
                [ngModel]="settings.currencies.includes(code)"
                (ngModelChange)="toggle(settings, code, $event)"
              />
              {{ code }}
            </label>
          }
        </fieldset>
      } @else {
        <tui-loader />
      }
      <footer>
        <a
          tuiButton
          appearance="secondary"
          iconStart="@tui.history"
          routerLink="/settings/prices"
        >
          {{ 'Price history' | i18n }}
        </a>
      </footer>
    </section>
    <section tuiCardLarge appearance="floating" tuiForm="m">
      <header tuiHeader="h6">
        <hgroup tuiTitle>
          <h2>{{ 'Electrum server' | i18n }}</h2>
          <p tuiSubtitle>
            {{
              'Watch-only wallets read their history from your own Electrum server, such as Fulcrum or electrs on your StartOS server. CoinCounter connects to it only while a watch-only wallet exists.'
                | i18n
            }}
          </p>
        </hgroup>
      </header>
      @if (settings.value(); as settings) {
        @if (settings.electrumFixed) {
          <tui-textfield>
            <label tuiLabel>{{ 'Address' | i18n }}</label>
            <input
              tuiInput
              [readonly]="true"
              [value]="settings.electrum.address"
            />
          </tui-textfield>
          <p class="note">
            {{
              'Set where CoinCounter is installed. On StartOS, change it with the Select Electrum Server action.'
                | i18n
            }}
          </p>
        } @else {
          <tui-textfield>
            <label tuiLabel>{{ 'Address' | i18n }}</label>
            <input
              tuiInput
              placeholder="fulcrum.local:50002"
              [(ngModel)]="address"
            />
          </tui-textfield>
          <label tuiLabel>
            <input type="checkbox" tuiSwitch [(ngModel)]="tls" />
            {{ 'Use TLS' | i18n }}
          </label>
        }
        @if (problem()) {
          <div tuiNotification appearance="negative">{{ problem() }}</div>
        } @else if (checked(); as checked) {
          <div tuiNotification appearance="positive">
            {{
              'Connected to {software} at block {height}.'
                | i18n: { software: checked.software, height: checked.height }
            }}
            @if (!checked.mainnet) {
              {{ 'This server follows a test network.' | i18n }}
            }
          </div>
        }
        @if (settings.electrum.fingerprint) {
          <p class="note">
            {{
              'Trusted certificate: {fingerprint}'
                | i18n: { fingerprint: settings.electrum.fingerprint }
            }}
          </p>
        }
        <footer>
          @if (settings.electrumFixed) {
            <button
              tuiButton
              type="button"
              [loading]="checking()"
              (click)="check(settings.electrum.address, false)"
            >
              {{ 'Check connection' | i18n }}
            </button>
          } @else {
            @if (settings.electrum.address) {
              <button
                tuiButton
                appearance="secondary"
                type="button"
                (click)="forget(settings)"
              >
                {{ 'Remove' | i18n }}
              </button>
            }
            <button
              tuiButton
              type="button"
              [disabled]="!address().trim()"
              [loading]="checking()"
              (click)="connect(settings)"
            >
              {{ 'Check and save' | i18n }}
            </button>
          }
        </footer>
      } @else {
        <tui-loader />
      }
    </section>
    <section tuiCardLarge appearance="floating">
      <header tuiHeader="h6">
        <h2 tuiTitle>{{ 'This browser' | i18n }}</h2>
      </header>
      <div tuiCell>
        <span tuiTitle>{{ 'Unit' | i18n }}</span>
        <tui-segmented>
          <label>
            <input
              type="radio"
              name="unit"
              value="btc"
              [(ngModel)]="display.unit"
            />
            BTC
          </label>
          <label>
            <input
              type="radio"
              name="unit"
              value="sats"
              [(ngModel)]="display.unit"
            />
            sats
          </label>
        </tui-segmented>
      </div>
      <div tuiCell>
        <span tuiTitle>{{ 'Language' | i18n }}</span>
        <tui-segmented>
          <label>
            <input
              type="radio"
              name="language"
              value="en"
              [ngModel]="i18n.language()"
              (ngModelChange)="i18n.use($event)"
            />
            English
          </label>
          <label>
            <input
              type="radio"
              name="language"
              value="es"
              [ngModel]="i18n.language()"
              (ngModelChange)="i18n.use($event)"
            />
            Español
          </label>
        </tui-segmented>
      </div>
    </section>
    <section tuiCardLarge appearance="floating">
      <header tuiHeader="h6">
        <hgroup tuiTitle>
          <h2>{{ 'Data' | i18n }}</h2>
          <p tuiSubtitle>
            {{
              'Download every wallet and its full history as a CSV file, or add wallets and entries from one.'
                | i18n
            }}
          </p>
        </hgroup>
      </header>
      <footer>
        <a
          tuiButton
          appearance="secondary"
          iconStart="@tui.download"
          href="/api/export.csv"
          download
        >
          {{ 'Export CSV' | i18n }}
        </a>
        <button
          tuiButton
          appearance="secondary"
          type="button"
          iconStart="@tui.upload"
          (click)="import()"
        >
          {{ 'Import CSV' | i18n }}
        </button>
      </footer>
    </section>
  `,
  styles: `
    :host > header {
      margin-block-end: 1rem;
    }

    section {
      margin-block-end: 1.5rem;
    }

    .note {
      margin: 0;
      color: var(--tui-text-secondary);
      font: var(--tui-typography-body-s);
      overflow-wrap: anywhere;
    }
  `,
})
export default class SettingsView {
  private readonly api = inject(Api)
  private readonly actions = inject(Actions)
  private readonly dialogs = inject(TuiDialogService)
  private readonly notifications = inject(TuiNotificationService)

  protected readonly i18n = inject(I18n)
  protected readonly display = inject(Display)
  protected readonly currencies = CURRENCIES
  protected readonly settings = resource({ loader: () => this.api.settings() })
  protected readonly address = linkedSignal(() =>
    this.settings.hasValue() ? this.settings.value().electrum.address : '',
  )
  protected readonly tls = linkedSignal(() =>
    this.settings.hasValue() ? this.settings.value().electrum.tls : true,
  )
  protected readonly checked = signal<ElectrumCheck | null>(null)
  protected readonly checking = signal(false)
  protected readonly problem = signal('')

  protected toggle(settings: SettingsPage, code: Currency, on: boolean) {
    void this.save({
      ...settings,
      currencies: on
        ? [...settings.currencies, code]
        : settings.currencies.filter(tracked => tracked !== code),
    })
  }

  protected import() {
    this.dialogs.open<boolean>(IMPORT_DIALOG).subscribe(() =>
      this.notifications
        .open(escape(this.i18n.t('The file was imported.')), {
          appearance: 'positive',
        })
        .subscribe(),
    )
  }

  protected async check(address: string, tls: boolean) {
    this.checking.set(true)
    this.problem.set('')

    try {
      const check = await this.api.checkElectrum({ address, tls })

      this.checked.set(check)

      return check
    } catch (error) {
      this.checked.set(null)
      this.problem.set(this.i18n.explain(error))

      return null
    } finally {
      this.checking.set(false)
    }
  }

  protected async connect(settings: SettingsPage) {
    const address = this.address().trim()
    const check = await this.check(address, this.tls())

    if (check) {
      await this.save({
        ...settings,
        electrum: { address, tls: this.tls(), fingerprint: check.fingerprint },
      })
    }
  }

  protected forget(settings: SettingsPage) {
    this.checked.set(null)
    this.problem.set('')
    void this.save({
      ...settings,
      electrum: { address: '', tls: true, fingerprint: '' },
    })
  }

  protected async save(settings: SettingsPage) {
    this.settings.set(settings)

    if (!(await this.actions.run(() => this.api.saveSettings(settings)))) {
      this.settings.reload()
    }
  }
}

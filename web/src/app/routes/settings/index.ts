import { Component, inject, resource } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { RouterLink } from '@angular/router'
import {
  TuiButton,
  TuiCell,
  TuiCheckbox,
  TuiDialogService,
  TuiLabel,
  TuiLoader,
  TuiNotificationService,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiSegmented, TuiSwitch } from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'
import {
  CURRENCIES,
  type Currency,
  type Settings,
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
    TuiCardLarge,
    TuiCell,
    TuiCheckbox,
    TuiForm,
    TuiHeader,
    TuiLabel,
    TuiLoader,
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
            (ngModelChange)="
              save({ fiat: $event, currencies: settings.currencies })
            "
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

  protected toggle(settings: Settings, code: Currency, on: boolean) {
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

  protected async save(settings: Settings) {
    this.settings.set(settings)

    if (!(await this.actions.run(() => this.api.saveSettings(settings)))) {
      this.settings.reload()
    }
  }
}

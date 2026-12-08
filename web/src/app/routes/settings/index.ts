import { Component, inject, resource } from '@angular/core'
import { FormsModule } from '@angular/forms'
import {
  TUI_DARK_MODE,
  TuiCheckbox,
  TuiLabel,
  TuiLoader,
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

@Component({
  imports: [
    FormsModule,
    TuiCardLarge,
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
      <header tuiHeader>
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
    </section>
    <section tuiCardLarge appearance="floating" tuiForm="m">
      <header tuiHeader>
        <h2 tuiTitle>{{ 'This browser' | i18n }}</h2>
      </header>
      <label tuiLabel>
        {{ 'Unit' | i18n }}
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
      </label>
      <label tuiLabel>
        {{ 'Language' | i18n }}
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
      </label>
      <label tuiLabel>
        {{ 'Theme' | i18n }}
        <tui-segmented>
          <label>
            <input
              type="radio"
              name="theme"
              [value]="false"
              [(ngModel)]="dark"
            />
            {{ 'Light' | i18n }}
          </label>
          <label>
            <input
              type="radio"
              name="theme"
              [value]="true"
              [(ngModel)]="dark"
            />
            {{ 'Dark' | i18n }}
          </label>
        </tui-segmented>
      </label>
    </section>
  `,
  styles: `
    section {
      margin-block-end: 1.5rem;
    }
  `,
})
export default class SettingsView {
  private readonly api = inject(Api)
  private readonly actions = inject(Actions)

  protected readonly i18n = inject(I18n)
  protected readonly display = inject(Display)
  protected readonly dark = inject(TUI_DARK_MODE)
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

  protected async save(settings: Settings) {
    this.settings.set(settings)

    if (!(await this.actions.run(() => this.api.saveSettings(settings)))) {
      this.settings.reload()
    }
  }
}

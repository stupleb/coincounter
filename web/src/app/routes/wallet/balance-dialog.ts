import { Component, inject, signal } from '@angular/core'
import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import {
  TuiAutoFocus,
  TuiDay,
  tuiMarkControlAsTouchedAndValidate,
} from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiError,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiInputDate,
  TuiInputNumber,
  TuiTextarea,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { NOTE_LENGTH, type BalanceEntry } from '../../../../../shared/api'
import { I18n, i18nPipe } from '../../i18n/i18n'
import { Api } from '../../services/api'
import { AMOUNT_FORMAT, Display } from '../../services/display'
import { GENESIS } from '../../utils/days'

export interface BalanceData {
  readonly wallet: number
  readonly entry: BalanceEntry | null
}

@Component({
  imports: [
    ReactiveFormsModule,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiInputDate,
    TuiInputNumber,
    TuiNotification,
    TuiTextarea,
    TuiTitle,
    i18nPipe,
  ],
  providers: [AMOUNT_FORMAT],
  template: `
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="save()">
      <header tuiHeader>
        <h2 tuiTitle [id]="context.id">
          {{ (entry ? 'Edit balance' : 'New balance') | i18n }}
        </h2>
      </header>
      <tui-textfield>
        <label tuiLabel>{{ 'Balance' | i18n }}</label>
        <input
          tuiInputNumber
          formControlName="sats"
          [min]="0"
          [postfix]="display.unit() === 'btc' ? ' BTC' : ' sats'"
          [tuiAutoFocus]="!mobile"
        />
      </tui-textfield>
      <tui-error formControlName="sats" />
      <tui-textfield>
        <label tuiLabel>{{ 'Day' | i18n }}</label>
        <input
          tuiInputDate
          formControlName="day"
          [min]="genesis"
          [max]="today"
        />
        <tui-calendar *tuiDropdown />
      </tui-textfield>
      <tui-error formControlName="day" />
      <tui-textfield>
        <label tuiLabel>{{ 'Note' | i18n }}</label>
        <textarea tuiTextarea formControlName="note"></textarea>
      </tui-textfield>
      <tui-error formControlName="note" />
      @if (error()) {
        <div tuiNotification appearance="negative">{{ error() }}</div>
      }
      <footer>
        <button
          tuiButton
          appearance="secondary"
          type="button"
          (click)="context.$implicit.complete()"
        >
          {{ 'Cancel' | i18n }}
        </button>
        <button tuiButton [loading]="saving()">{{ 'Save' | i18n }}</button>
      </footer>
    </form>
  `,
})
export class BalanceDialog {
  private readonly api = inject(Api)
  private readonly i18n = inject(I18n)

  protected readonly context =
    injectContext<TuiDialogContext<boolean, BalanceData>>()
  protected readonly entry = this.context.data.entry
  protected readonly display = inject(Display)
  protected readonly mobile = inject(WA_IS_MOBILE)
  protected readonly genesis = GENESIS
  protected readonly today = TuiDay.currentLocal()
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    sats: [
      this.entry ? this.display.fromSats(this.entry.sats) : null,
      Validators.required,
    ],
    day: [
      this.entry ? TuiDay.jsonParse(this.entry.day) : this.today,
      Validators.required,
    ],
    note: [this.entry?.note ?? '', Validators.maxLength(NOTE_LENGTH)],
  })

  protected async save() {
    tuiMarkControlAsTouchedAndValidate(this.form)

    const { sats, day, note } = this.form.getRawValue()

    if (this.form.invalid || sats === null) return

    const balance = { day: day.toJSON(), sats: this.display.toSats(sats), note }

    this.saving.set(true)

    try {
      await (this.entry
        ? this.api.saveBalance(this.entry.id, balance)
        : this.api.addBalance(this.context.data.wallet, balance))
      this.context.completeWith(true)
    } catch (error) {
      this.error.set(this.i18n.explain(error))
    } finally {
      this.saving.set(false)
    }
  }
}

export const BALANCE_DIALOG = new PolymorpheusComponent(BalanceDialog)

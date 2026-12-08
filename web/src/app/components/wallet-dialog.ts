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
  TuiInput,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiChevron,
  TuiDataListWrapper,
  TuiInputDate,
  TuiInputNumber,
  TuiSelect,
  TuiSwitch,
  TuiTextarea,
} from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import {
  WALLET_TYPES,
  type Wallet,
  type WalletType,
  NAME_LENGTH,
  NOTE_LENGTH,
} from '../../../../shared/api'
import { I18n, i18nPipe } from '../i18n/i18n'
import { Api } from '../services/api'
import { AMOUNT_FORMAT, Display } from '../services/display'
import { GENESIS } from '../utils/days'
import { TYPES } from '../utils/wallet-types'

@Component({
  imports: [
    ReactiveFormsModule,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiDataListWrapper,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiInput,
    TuiInputDate,
    TuiInputNumber,
    TuiNotification,
    TuiSelect,
    TuiSwitch,
    TuiTextarea,
    TuiTitle,
    i18nPipe,
  ],
  providers: [AMOUNT_FORMAT],
  template: `
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="save()">
      <header tuiHeader>
        <h2 tuiTitle [id]="context.id">
          {{ (wallet ? 'Edit wallet' : 'New wallet') | i18n }}
        </h2>
      </header>
      <tui-textfield>
        <label tuiLabel>{{ 'Name' | i18n }}</label>
        <input tuiInput formControlName="name" [tuiAutoFocus]="!mobile" />
      </tui-textfield>
      <tui-error formControlName="name" />
      <tui-textfield
        tuiChevron
        [stringify]="label"
        [tuiTextfieldCleaner]="false"
      >
        <label tuiLabel>{{ 'Type' | i18n }}</label>
        <input tuiSelect formControlName="type" />
        <tui-data-list-wrapper *tuiDropdown [items]="types" />
      </tui-textfield>
      @if (!wallet) {
        <fieldset>
          <tui-textfield>
            <label tuiLabel>{{ 'Balance' | i18n }}</label>
            <input
              tuiInputNumber
              formControlName="sats"
              [min]="0"
              [postfix]="display.unit() === 'btc' ? ' BTC' : ' sats'"
            />
          </tui-textfield>
          <tui-textfield>
            <label tuiLabel>{{ 'As of' | i18n }}</label>
            <input
              tuiInputDate
              formControlName="day"
              [min]="genesis"
              [max]="today"
            />
            <tui-calendar *tuiDropdown />
          </tui-textfield>
        </fieldset>
      }
      <tui-textfield>
        <label tuiLabel>{{ 'Notes' | i18n }}</label>
        <textarea tuiTextarea formControlName="notes"></textarea>
      </tui-textfield>
      <tui-error formControlName="notes" />
      <label tuiLabel>
        <input type="checkbox" tuiSwitch formControlName="excluded" />
        {{ 'Leave out of the total' | i18n }}
      </label>
      @if (wallet) {
        <label tuiLabel>
          <input type="checkbox" tuiSwitch formControlName="archived" />
          {{ 'Archived' | i18n }}
        </label>
      }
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
export class WalletDialog {
  private readonly api = inject(Api)
  private readonly i18n = inject(I18n)

  protected readonly context =
    injectContext<TuiDialogContext<number, Wallet | null>>()
  protected readonly wallet = this.context.data
  protected readonly display = inject(Display)
  protected readonly mobile = inject(WA_IS_MOBILE)
  protected readonly types = WALLET_TYPES
  protected readonly genesis = GENESIS
  protected readonly today = TuiDay.currentLocal()
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly label = (type: WalletType) =>
    this.i18n.t(TYPES[type].label)
  protected readonly form = inject(NonNullableFormBuilder).group({
    name: [
      this.wallet?.name ?? '',
      [Validators.required, Validators.maxLength(NAME_LENGTH)],
    ],
    type: [this.wallet?.type ?? ('hardware' as WalletType)],
    notes: [this.wallet?.notes ?? '', Validators.maxLength(NOTE_LENGTH)],
    excluded: [this.wallet?.excluded ?? false],
    archived: [this.wallet?.archived ?? false],
    sats: [null as number | null],
    day: [this.today],
  })

  protected async save() {
    tuiMarkControlAsTouchedAndValidate(this.form)

    if (this.form.invalid) return

    const { sats, day, ...fields } = this.form.getRawValue()

    this.saving.set(true)

    try {
      if (this.wallet) {
        await this.api.saveWallet(this.wallet.id, fields)
        this.context.completeWith(this.wallet.id)
      } else {
        const balance =
          sats === null
            ? null
            : { day: day.toJSON(), sats: this.display.toSats(sats), note: '' }

        this.context.completeWith(
          (await this.api.addWallet({ ...fields, balance })).id,
        )
      }
    } catch (error) {
      this.error.set(this.i18n.explain(error))
    } finally {
      this.saving.set(false)
    }
  }
}

export const WALLET_DIALOG = new PolymorpheusComponent(WalletDialog)

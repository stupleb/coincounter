import { Component, computed, inject, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import {
  type AbstractControl,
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
  TuiCell,
  type TuiDialogContext,
  TuiError,
  TuiIcon,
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
  TuiTooltip,
} from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import {
  NOTE_LENGTH,
  type MoveEntry,
  type Wallet,
} from '../../../../../shared/api'
import { I18n, i18nPipe, type i18nKey } from '../../i18n/i18n'
import { AmountPipe } from '../../pipes/amount'
import { Api } from '../../services/api'
import { AMOUNT_FORMAT, Display } from '../../services/display'
import { GENESIS } from '../../utils/days'

export interface MoveData {
  readonly from: number
  readonly entry: MoveEntry | null
  readonly wallets: readonly Wallet[]
}

const feeBelowAmount = (form: AbstractControl) => {
  const { sats, fee, feeFromAmount } = form.value

  return feeFromAmount && fee >= sats ? { fee: true } : null
}

@Component({
  imports: [
    AmountPipe,
    ReactiveFormsModule,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiCell,
    TuiChevron,
    TuiDataListWrapper,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInputDate,
    TuiInputNumber,
    TuiNotification,
    TuiSelect,
    TuiSwitch,
    TuiTextarea,
    TuiTitle,
    TuiTooltip,
    i18nPipe,
  ],
  providers: [AMOUNT_FORMAT],
  template: `
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="save()">
      <header tuiHeader>
        <hgroup tuiTitle>
          <h2 [id]="context.id">
            {{ (entry ? 'Edit move' : 'Move bitcoin') | i18n }}
          </h2>
          <p tuiSubtitle>
            {{ 'From {wallet}' | i18n: { wallet: name(from) } }}
          </p>
        </hgroup>
      </header>
      @if (open.length) {
        <tui-textfield
          tuiChevron
          [stringify]="name"
          [disabledItemHandler]="locked"
          [tuiTextfieldCleaner]="false"
        >
          <label tuiLabel>{{ 'To' | i18n }}</label>
          <input tuiSelect formControlName="to" />
          @if (open.length < targets.length) {
            <tui-icon [tuiTooltip]="lockedHelp" />
          }
          <tui-data-list-wrapper *tuiDropdown [items]="targets" />
        </tui-textfield>
        <ng-template #lockedHelp>{{ help | i18n }}</ng-template>
        <fieldset>
          <tui-textfield>
            <label tuiLabel>{{ 'Amount' | i18n }}</label>
            <input
              tuiInputNumber
              formControlName="sats"
              [min]="0"
              [postfix]="postfix()"
              [tuiAutoFocus]="!mobile"
            />
          </tui-textfield>
          <tui-textfield>
            <label tuiLabel>{{ 'Fee' | i18n }}</label>
            <input
              tuiInputNumber
              formControlName="fee"
              [min]="0"
              [postfix]="postfix()"
            />
          </tui-textfield>
        </fieldset>
        <tui-error formControlName="sats" />
        <label tuiLabel>
          <input type="checkbox" tuiSwitch formControlName="feeFromAmount" />
          {{ 'Fee taken from the amount' | i18n }}
        </label>
        @if (form.hasError('fee')) {
          <div tuiNotification appearance="warning">
            {{ 'The fee must be less than the amount.' | i18n }}
          </div>
        }
        <section tuiCardLarge="compact" appearance="secondary-grayscale">
          <div tuiCell>
            <span tuiTitle>{{ name(from) }}</span>
            <b>{{ effect().from | amount: true }}</b>
          </div>
          <div tuiCell>
            <span tuiTitle>{{ name(value().to ?? 0) }}</span>
            <b>{{ effect().to | amount: true }}</b>
          </div>
        </section>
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
        <tui-textfield>
          <label tuiLabel>{{ 'Note' | i18n }}</label>
          <textarea tuiTextarea formControlName="note"></textarea>
        </tui-textfield>
        <tui-error formControlName="note" />
      } @else if (targets.length) {
        <div tuiNotification appearance="info">{{ help | i18n }}</div>
      } @else {
        <div tuiNotification appearance="info">
          {{
            (shelved
              ? 'Add another wallet first, or unarchive one.'
              : 'Add another wallet first.'
            ) | i18n
          }}
        </div>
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
        @if (open.length) {
          <button tuiButton [loading]="saving()">{{ 'Save' | i18n }}</button>
        }
      </footer>
    </form>
  `,
})
export class MoveDialog {
  private readonly api = inject(Api)
  private readonly i18n = inject(I18n)
  private readonly display = inject(Display)

  protected readonly context =
    injectContext<TuiDialogContext<boolean, MoveData>>()
  protected readonly entry = this.context.data.entry
  protected readonly from = this.entry?.from ?? this.context.data.from
  protected readonly targets = this.context.data.wallets
    .filter(
      ({ id, archived }) =>
        id !== this.from && (!archived || id === this.entry?.to),
    )
    .map(wallet => wallet.id)
  // Their balance comes from the chain or the node, so a move can't change it.
  protected readonly locked = (id: number) => {
    const wallet = this.context.data.wallets.find(wallet => wallet.id === id)

    return !!(wallet?.watch ?? wallet?.node)
  }
  protected readonly open = this.targets.filter(id => !this.locked(id))
  protected readonly shelved = this.context.data.wallets.some(
    ({ id, archived }) => archived && id !== this.from,
  )
  protected readonly help: i18nKey =
    "Watch-only wallets and the wallet following your LND node can't be chosen: their balance comes from the chain or the node. To record bitcoin sent to one, add a new balance to this wallet with the reduced amount, and the other wallet catches up on its own."
  protected readonly mobile = inject(WA_IS_MOBILE)
  protected readonly genesis = GENESIS
  protected readonly today = TuiDay.currentLocal()
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly postfix = computed(() =>
    this.display.unit() === 'btc' ? ' BTC' : ' sats',
  )
  protected readonly name = (id: number) =>
    this.context.data.wallets.find(wallet => wallet.id === id)?.name ?? ''
  protected readonly form = inject(NonNullableFormBuilder).group(
    {
      to: [this.entry?.to ?? this.open[0] ?? 0],
      sats: [
        this.entry ? this.display.fromSats(this.entry.sats) : null,
        Validators.required,
      ],
      fee: [this.display.fromSats(this.entry?.fee ?? 0), Validators.required],
      feeFromAmount: [this.entry?.feeFromAmount ?? false],
      day: [
        this.entry ? TuiDay.jsonParse(this.entry.day) : this.today,
        Validators.required,
      ],
      note: [this.entry?.note ?? '', Validators.maxLength(NOTE_LENGTH)],
    },
    { validators: feeBelowAmount },
  )
  protected readonly value = toSignal(this.form.valueChanges, {
    initialValue: this.form.value,
  })
  protected readonly effect = computed(
    ({ sats, fee, feeFromAmount } = this.value()) => {
      const amount = this.display.toSats(sats ?? 0)
      const cost = this.display.toSats(fee ?? 0)

      return {
        from: -amount - (feeFromAmount ? 0 : cost),
        to: amount - (feeFromAmount ? cost : 0),
      }
    },
  )

  protected async save() {
    tuiMarkControlAsTouchedAndValidate(this.form)

    const { to, sats, fee, feeFromAmount, day, note } = this.form.getRawValue()

    if (this.form.invalid || sats === null) return

    const move = {
      from: this.from,
      to,
      day: day.toJSON(),
      sats: this.display.toSats(sats),
      fee: this.display.toSats(fee),
      feeFromAmount,
      note,
    }

    this.saving.set(true)

    try {
      await (this.entry
        ? this.api.saveMove(this.entry.id, move)
        : this.api.addMove(move))
      this.context.completeWith(true)
    } catch (error) {
      this.error.set(this.i18n.explain(error))
    } finally {
      this.saving.set(false)
    }
  }
}

export const MOVE_DIALOG = new PolymorpheusComponent(MoveDialog)

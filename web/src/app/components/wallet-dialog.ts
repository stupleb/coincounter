import { Component, computed, inject, resource, signal } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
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
  TuiDialogService,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiNotification,
  TuiNumberFormat,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TUI_CONFIRM,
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
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { firstValueFrom } from 'rxjs'
import {
  GAP_LIMIT,
  NAME_LENGTH,
  NOTE_LENGTH,
  WALLET_TYPES,
  WATCH_SCRIPTS,
  type Wallet,
  type WalletType,
  type WatchScript,
} from '../../../../shared/api'
import { I18n, i18nPipe } from '../i18n/i18n'
import { Api } from '../services/api'
import { AMOUNT_FORMAT, Display } from '../services/display'
import { escape } from '../utils/html'
import { GENESIS } from '../utils/days'
import { TYPES } from '../utils/wallet-types'
import { SCRIPTS } from '../utils/watch-scripts'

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
    TuiIcon,
    TuiInput,
    TuiInputDate,
    TuiInputNumber,
    TuiNotification,
    TuiNumberFormat,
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
      @if (!wallet?.watch) {
        <label tuiLabel>
          <input type="checkbox" tuiSwitch formControlName="watched" />
          {{ 'Watch-only, from a public key' | i18n }}
        </label>
      }
      @if (watched()) {
        <tui-textfield>
          <label tuiLabel>{{ 'Public key or descriptor' | i18n }}</label>
          <textarea
            tuiTextarea
            formControlName="key"
            [placeholder]="
              wallet?.watch
                ? ('Leave empty to keep the current key.' | i18n)
                : 'xpub…, zpub…, wpkh(…)'
            "
          ></textarea>
          <tui-icon [tuiTooltip]="keyHelp" />
        </tui-textfield>
        <ng-template #keyHelp>
          {{
            'The extended public key or output descriptor from your wallet app, usually in its account or export settings. With it, CoinCounter finds the addresses and balance of the wallet but cannot spend from it. Keep it private: it reveals every address of the wallet.'
              | i18n
          }}
        </ng-template>
        @if (preview.error()) {
          <tui-error [error]="i18n.explain(preview.error())" />
        } @else if (preview.value(); as preview) {
          <p class="first">
            {{ 'First address: {address}' | i18n: { address: preview.first } }}
            <br />
            {{
              'Check that your wallet app shows the same first receive address.'
                | i18n
            }}
          </p>
        }
        @if (preview.hasValue() && preview.value().asked) {
          <tui-textfield
            tuiChevron
            [stringify]="script"
            [tuiTextfieldCleaner]="false"
          >
            <label tuiLabel>{{ 'Address type' | i18n }}</label>
            <input tuiSelect formControlName="script" />
            <tui-data-list-wrapper *tuiDropdown [items]="scripts" />
          </tui-textfield>
        }
        <tui-textfield [tuiNumberFormat]="{ precision: 0 }">
          <label tuiLabel>{{ 'Gap limit' | i18n }}</label>
          <input tuiInputNumber formControlName="gap" [min]="1" [max]="1000" />
          <tui-icon [tuiTooltip]="gapHelp" />
        </tui-textfield>
        <ng-template #gapHelp>
          {{
            'How many unused addresses in a row CoinCounter checks before it stops looking. 20 suits most wallets; raise it if payments are missing, such as after handing out many addresses that were never paid.'
              | i18n
          }}
        </ng-template>
      } @else if (!wallet) {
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
  styles: `
    .first {
      margin: 0;
      color: var(--tui-text-secondary);
      overflow-wrap: anywhere;
    }
  `,
})
export class WalletDialog {
  private readonly api = inject(Api)
  private readonly dialogs = inject(TuiDialogService)

  protected readonly i18n = inject(I18n)
  protected readonly context =
    injectContext<TuiDialogContext<number, Wallet | null>>()
  protected readonly wallet = this.context.data
  protected readonly display = inject(Display)
  protected readonly mobile = inject(WA_IS_MOBILE)
  protected readonly types = WALLET_TYPES
  protected readonly scripts = WATCH_SCRIPTS
  protected readonly genesis = GENESIS
  protected readonly today = TuiDay.currentLocal()
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly label = (type: WalletType) =>
    this.i18n.t(TYPES[type].label)
  protected readonly script = (script: WatchScript) =>
    this.i18n.t(SCRIPTS[script])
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
    watched: [!!this.wallet?.watch],
    key: [''],
    script: [this.wallet?.watch?.script ?? ('wpkh' as WatchScript)],
    gap: [this.wallet?.watch?.gap ?? GAP_LIMIT, Validators.required],
  })
  protected readonly watched = toSignal(
    this.form.controls.watched.valueChanges,
    {
      initialValue: this.form.controls.watched.value,
    },
  )
  private readonly typed = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  })
  protected readonly preview = resource({
    params: () => {
      const key = this.typed().key?.trim()

      return this.watched() && key
        ? { key, script: this.typed().script ?? 'wpkh' }
        : undefined
    },
    loader: ({ params }) => this.api.previewWatch(params.key, params.script),
  })
  private readonly converting = computed(
    () => !!this.wallet && !this.wallet.watch && this.watched(),
  )

  protected async save() {
    tuiMarkControlAsTouchedAndValidate(this.form)

    if (this.form.invalid) return

    const { sats, day, watched, key, script, gap, ...fields } =
      this.form.getRawValue()
    const watch = watched ? { key: key.trim(), script, gap } : null

    if (watch && !watch.key && !this.wallet?.watch) {
      this.error.set(this.i18n.t('Enter a public key or descriptor.'))

      return
    }

    if (this.converting() && !(await this.confirm())) return

    this.saving.set(true)

    try {
      if (this.wallet) {
        await this.api.saveWallet(this.wallet.id, fields)

        if (watch && (watch.key || watch.gap !== this.wallet.watch?.gap)) {
          await this.api.watchWallet(this.wallet.id, watch)
        }

        this.context.completeWith(this.wallet.id)
      } else {
        const balance =
          sats === null || watch
            ? null
            : { day: day.toJSON(), sats: this.display.toSats(sats), note: '' }

        this.context.completeWith(
          (await this.api.addWallet({ ...fields, balance, watch })).id,
        )
      }
    } catch (error) {
      this.error.set(this.i18n.explain(error))
    } finally {
      this.saving.set(false)
    }
  }

  private confirm() {
    return firstValueFrom(
      this.dialogs.open<boolean>(TUI_CONFIRM, {
        label: escape(
          this.i18n.t('Watch {wallet} from the chain?', {
            wallet: this.wallet?.name ?? '',
          }),
        ),
        size: 's',
        data: {
          content: escape(
            this.i18n.t(
              'Its balances are replaced by its history from the chain.',
            ),
          ),
          yes: this.i18n.t('Watch it'),
          no: this.i18n.t('Cancel'),
        },
      }),
      { defaultValue: false },
    )
  }
}

export const WALLET_DIALOG = new PolymorpheusComponent(WalletDialog)

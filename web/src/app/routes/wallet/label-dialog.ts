import { Component, inject, signal } from '@angular/core'
import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms'
import { WA_IS_MOBILE } from '@ng-web-apis/platform'
import { TuiAutoFocus } from '@taiga-ui/cdk'
import {
  TuiButton,
  type TuiDialogContext,
  TuiError,
  TuiInput,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading } from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import { NOTE_LENGTH, type TxEntry } from '../../../../../shared/api'
import { I18n, i18nPipe } from '../../i18n/i18n'
import { Api } from '../../services/api'
import { Display } from '../../services/display'

@Component({
  imports: [
    ReactiveFormsModule,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    TuiForm,
    TuiHeader,
    TuiInput,
    TuiNotification,
    TuiTitle,
    i18nPipe,
  ],
  template: `
    <form tuiForm="m" [formGroup]="form" (submit.prevent)="save()">
      <header tuiHeader>
        <h2 tuiTitle [id]="context.id">
          {{ 'Label' | i18n }}
          <span tuiSubtitle>
            <code>{{ display.mask(context.data.txid) }}</code>
          </span>
        </h2>
      </header>
      <tui-textfield>
        <label tuiLabel>{{ 'Label' | i18n }}</label>
        <input tuiInput formControlName="label" [tuiAutoFocus]="!mobile" />
      </tui-textfield>
      <tui-error formControlName="label" />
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
    code {
      overflow-wrap: anywhere;
    }
  `,
})
export class LabelDialog {
  private readonly api = inject(Api)
  private readonly i18n = inject(I18n)

  protected readonly context =
    injectContext<TuiDialogContext<boolean, TxEntry>>()
  protected readonly mobile = inject(WA_IS_MOBILE)
  protected readonly display = inject(Display)
  protected readonly saving = signal(false)
  protected readonly error = signal('')
  protected readonly form = inject(NonNullableFormBuilder).group({
    label: [this.context.data.label, Validators.maxLength(NOTE_LENGTH)],
  })

  protected async save() {
    if (this.form.invalid) return

    this.saving.set(true)

    try {
      await this.api.saveLabel(
        this.context.data.txid,
        this.form.getRawValue().label.trim(),
      )
      this.context.completeWith(true)
    } catch (error) {
      this.error.set(this.i18n.explain(error))
    } finally {
      this.saving.set(false)
    }
  }
}

export const LABEL_DIALOG = new PolymorpheusComponent(LabelDialog)

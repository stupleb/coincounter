import { Component, computed, inject, resource, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import {
  TuiButton,
  type TuiDialogContext,
  TuiLink,
  TuiLoader,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiButtonLoading, type TuiFileLike, TuiFiles } from '@taiga-ui/kit'
import { TuiForm, TuiHeader } from '@taiga-ui/layout'
import { injectContext, PolymorpheusComponent } from '@taiga-ui/polymorpheus'
import {
  WALLET_TYPES,
  type ImportIssue,
  type ImportPlan,
} from '../../../../../shared/api'
import { I18n, i18nPipe, type i18nKey } from '../../i18n/i18n'
import { Api } from '../../services/api'

const COLUMNS: readonly { names: readonly string[]; text: i18nKey }[] = [
  { names: ['date'], text: 'Required. The day, written YYYY-MM-DD.' },
  {
    names: ['wallet'],
    text: 'Required. The name of the wallet; a new name adds a wallet.',
  },
  { names: ['amount'], text: 'Required. Bitcoin, with up to 8 decimals.' },
  { names: ['entry'], text: 'balance (the default), move_out or move_in.' },
  {
    names: ['other_wallet'],
    text: 'For a move: the wallet on the other side.',
  },
  { names: ['fee'], text: 'For a move: its fee, in bitcoin.' },
  {
    names: ['fee_from_amount'],
    text: 'For a move: true if the fee comes out of the amount.',
  },
  { names: ['note'], text: 'Any text.' },
  { names: ['wallet_type'], text: 'For a new wallet: {types}.' },
  {
    names: ['wallet_archived', 'wallet_excluded'],
    text: 'For a new wallet: true or false.',
  },
  { names: ['wallet_notes'], text: 'For a new wallet: its notes.' },
  {
    names: ['added'],
    text: 'When the entry was added; it keeps same-day entries in order.',
  },
]

const SHOWN = 10

@Component({
  imports: [
    FormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiFiles,
    TuiForm,
    TuiHeader,
    TuiLink,
    TuiLoader,
    TuiNotification,
    TuiTitle,
    i18nPipe,
  ],
  template: `
    <form tuiForm="m" (submit.prevent)="apply()">
      <header tuiHeader>
        <hgroup tuiTitle>
          <h2 [id]="context.id">{{ 'Import CSV' | i18n }}</h2>
          <p tuiSubtitle>
            {{
              'Each row adds a balance or a move. Use the columns of the export: the easiest start is to export and edit that file.'
                | i18n
            }}
          </p>
        </hgroup>
      </header>
      <dl>
        @for (column of columns; track $index) {
          <dt>
            @for (name of column.names; track name) {
              <code>{{ name }}</code>
            }
          </dt>
          <dd>{{ column.text | i18n: { types } }}</dd>
        }
      </dl>
      <p class="hint">
        {{
          'Other columns, such as change and balance, are ignored. Files separated by semicolons, with decimal commas, work too.'
            | i18n
        }}
        <a tuiLink href="/coincounter-template.csv" download>
          {{ 'Download the template' | i18n }}
        </a>
      </p>
      @if (file(); as chosen) {
        <tui-files>
          <tui-file
            showDelete="always"
            [file]="chosen"
            (remove)="file.set(null)"
          />
        </tui-files>
        @if (plan.error()) {
          <div tuiNotification appearance="negative">
            {{ i18n.explain(plan.error()) }}
          </div>
        } @else if (plan.value(); as plan) {
          @if (plan.issues.length) {
            <div tuiNotification appearance="negative">
              <ul>
                @for (issue of plan.issues.slice(0, shown); track $index) {
                  <li>{{ describe(issue) }}</li>
                }
              </ul>
              @if (plan.issues.length > shown) {
                {{
                  'And {count} more.'
                    | i18n: { count: plan.issues.length - shown }
                }}
              }
            </div>
          } @else {
            <ul>
              @if (adds(plan)) {
                @if (plan.wallets.length) {
                  <li>
                    {{
                      'New wallets: {count}'
                        | i18n: { count: plan.wallets.length }
                    }}
                    ({{ plan.wallets.join(', ') }})
                  </li>
                }
                <li>
                  {{ 'Balances: {count}' | i18n: { count: plan.balances } }}
                </li>
                <li>{{ 'Moves: {count}' | i18n: { count: plan.moves } }}</li>
              } @else {
                <li>{{ 'Nothing new to import.' | i18n }}</li>
              }
              @if (plan.skipped) {
                <li>
                  {{
                    'Already in CoinCounter: {count}'
                      | i18n: { count: plan.skipped }
                  }}
                </li>
              }
            </ul>
          }
        } @else {
          <tui-loader />
        }
      } @else {
        <label tuiInputFiles>
          <input
            tuiInputFiles
            accept=".csv,text/csv"
            [ngModel]="null"
            [ngModelOptions]="{ standalone: true }"
            (ngModelChange)="choose($event)"
          />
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
        <button tuiButton [disabled]="!ready()" [loading]="importing()">
          {{ 'Import' | i18n }}
        </button>
      </footer>
    </form>
  `,
  styles: `
    dl {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 0.375rem 1rem;
      margin: 0;
    }

    dt {
      display: flex;
      flex-direction: column;
    }

    dd {
      margin: 0;
      color: var(--tui-text-secondary);
    }

    :host-context(tui-root._mobile) dl {
      grid-template-columns: 1fr;
      row-gap: 0;
    }

    :host-context(tui-root._mobile) dd {
      margin-block-end: 0.5rem;
    }

    .hint {
      margin: 0;
      color: var(--tui-text-secondary);
    }

    ul {
      margin: 0;
      padding-inline-start: 1.25rem;
    }
  `,
})
export class ImportDialog {
  private readonly api = inject(Api)

  protected readonly i18n = inject(I18n)
  protected readonly context = injectContext<TuiDialogContext<boolean>>()
  protected readonly columns = COLUMNS
  protected readonly shown = SHOWN
  protected readonly types = WALLET_TYPES.join(', ')
  protected readonly file = signal<File | null>(null)
  protected readonly importing = signal(false)
  protected readonly error = signal('')
  protected readonly plan = resource({
    params: () => this.file() ?? undefined,
    loader: async ({ params }) => this.api.importCsv(await params.text()),
  })
  protected readonly ready = computed(
    () =>
      this.plan.hasValue() &&
      !this.plan.value().issues.length &&
      this.adds(this.plan.value()),
  )

  protected adds(plan: ImportPlan) {
    return plan.wallets.length + plan.balances + plan.moves > 0
  }

  protected describe(issue: ImportIssue) {
    const message = this.i18n.say(issue)

    return issue.line
      ? this.i18n.t('Line {line}: {message}', { line: issue.line, message })
      : message
  }

  protected choose(file: TuiFileLike | null) {
    this.error.set('')
    this.file.set(file instanceof File ? file : null)
  }

  protected async apply() {
    const file = this.file()

    if (!file || !this.ready()) return

    this.importing.set(true)

    try {
      await this.api.importCsv(await file.text(), true)
      this.context.completeWith(true)
    } catch (error) {
      this.error.set(this.i18n.explain(error))
    } finally {
      this.importing.set(false)
    }
  }
}

export const IMPORT_DIALOG = new PolymorpheusComponent(ImportDialog)

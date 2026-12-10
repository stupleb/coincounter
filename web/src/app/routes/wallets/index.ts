import { NgTemplateOutlet } from '@angular/common'
import {
  Component,
  computed,
  inject,
  input,
  resource,
  signal,
} from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import {
  TuiButton,
  TuiDialogService,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiAvatar, TuiFilter, TuiSegmented } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { interval } from 'rxjs'
import {
  WALLET_TYPES,
  type Wallet,
  type WalletType,
} from '../../../../../shared/api'
import { Allocation } from '../../components/allocation'
import { Chart } from '../../components/chart'
import { WalletSplitChart } from '../../components/wallet-split'
import { WALLET_DIALOG } from '../../components/wallet-dialog'
import { I18n, i18nPipe, type i18nKey } from '../../i18n/i18n'
import { AmountPipe } from '../../pipes/amount'
import { FiatPipe, RatePipe, WhenPipe } from '../../pipes/fiat'
import { Api } from '../../services/api'
import { Display, type Sort } from '../../services/display'
import { walletSplit } from '../../utils/wallet-split'
import { TYPES } from '../../utils/wallet-types'
import { WalletRow } from './row'

const SORTS: readonly { readonly sort: Sort; readonly label: i18nKey }[] = [
  { sort: 'name', label: 'Name' },
  { sort: 'sats', label: 'Amount' },
  { sort: 'updated', label: 'Updated' },
]

@Component({
  imports: [
    Allocation,
    AmountPipe,
    Chart,
    FiatPipe,
    RatePipe,
    WhenPipe,
    FormsModule,
    NgTemplateOutlet,
    RouterLink,
    TuiAvatar,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiFilter,
    TuiHeader,
    TuiLoader,
    TuiSegmented,
    TuiTitle,
    WalletRow,
    WalletSplitChart,
    i18nPipe,
  ],
  template: `
    @if (summary.error()) {
      <tui-block-status>
        <h2>{{ 'Something went wrong.' | i18n }}</h2>
        <button tuiButton type="button" (click)="summary.reload()">
          {{ 'Try again' | i18n }}
        </button>
      </tui-block-status>
    } @else if (summary.value(); as summary) {
      <header tuiHeader>
        <hgroup tuiTitle>
          <p tuiCaption>{{ 'Total' | i18n }}</p>
          <h1 class="g-headline">{{ summary.total | amount }}</h1>
          @if (summary.prices.length) {
            <p tuiSubtitle>{{ summary.total | fiat: summary.prices }}</p>
            <p tuiSubtitle>
              <small>
                {{ summary.prices | rate
                }}{{ summary.prices[0].fetchedAt | when }}
              </small>
            </p>
          }
          @if (selected().length) {
            <p tuiSubtitle>
              {{
                '{amount} in the wallets shown'
                  | i18n: { amount: (subtotal() | amount) }
              }}
            </p>
          }
        </hgroup>
        <aside tuiAccessories>
          <button tuiButton type="button" iconStart="@tui.plus" (click)="add()">
            {{ 'Add wallet' | i18n }}
          </button>
        </aside>
      </header>
      @if (summary.series.sats.length > 1) {
        <section class="chart" [appChart]="summary.series"></section>
      }
      @if (summary.wallets.length > 1) {
        <div class="tools">
          @if (present().length > 1) {
            <tui-filter
              size="s"
              [attr.aria-label]="'Filter by type' | i18n"
              [items]="present()"
              [badgeHandler]="count"
              [content]="label"
              [ngModel]="selected()"
              (ngModelChange)="filter($event)"
            />
          }
          <span class="sort">
            <tui-segmented size="s" [attr.aria-label]="'Sort by' | i18n">
              @for (option of sorts; track option.sort) {
                <label>
                  <input
                    type="radio"
                    name="sort"
                    [value]="option.sort"
                    [ngModel]="display.sort()"
                    (ngModelChange)="display.sortBy($event)"
                  />
                  {{ option.label | i18n }}
                </label>
              }
            </tui-segmented>
            <button
              tuiIconButton
              appearance="secondary"
              size="s"
              type="button"
              [iconStart]="
                display.descending()
                  ? '@tui.arrow-down-wide-narrow'
                  : '@tui.arrow-down-narrow-wide'
              "
              (click)="display.descending.set(!display.descending())"
            >
              {{ (display.descending() ? 'Descending' : 'Ascending') | i18n }}
            </button>
          </span>
        </div>
      }
      @if (split().parts.length > 1 && !display.hidden()) {
        <app-wallet-split [split]="split()" />
      }
      @if (summary.wallets.length) {
        <ng-container
          *ngTemplateOutlet="list; context: { $implicit: groups().counted }"
        />
        @if (groups().excluded.length) {
          <h2 tuiHeader="h6">{{ 'Not counted in the total' | i18n }}</h2>
          <ng-container
            *ngTemplateOutlet="list; context: { $implicit: groups().excluded }"
          />
        }
        @if (groups().archived.length) {
          <button
            tuiButton
            appearance="flat"
            type="button"
            [iconEnd]="archived() ? '@tui.chevron-up' : '@tui.chevron-down'"
            (click)="archived.set(!archived())"
          >
            {{
              'Archived ({count})' | i18n: { count: groups().archived.length }
            }}
          </button>
          @if (archived()) {
            <ng-container
              *ngTemplateOutlet="
                list;
                context: { $implicit: groups().archived }
              "
            />
          }
        }
        @if (mixed()) {
          <app-allocation [wallets]="counted()" />
        }
      } @else {
        <tui-block-status>
          <span tuiSlot="top" tuiAvatar="@tui.coins" size="xl"></span>
          <h2>{{ 'No wallets yet' | i18n }}</h2>
          {{
            'Add each place you keep bitcoin, with what it holds today.' | i18n
          }}
          <button tuiButton type="button" iconStart="@tui.plus" (click)="add()">
            {{ 'Add wallet' | i18n }}
          </button>
        </tui-block-status>
      }
    } @else {
      <tui-loader size="l" />
    }
    <ng-template #list let-wallets>
      @if (wallets.length) {
        <section tuiCardLarge="compact" appearance="floating">
          @for (wallet of wallets; track wallet.id) {
            <a
              [appWallet]="wallet"
              [price]="price()"
              [color]="split().colors.get(wallet.id)"
              [routerLink]="['/wallets', wallet.id]"
            ></a>
          }
        </section>
      }
    </ng-template>
  `,
  styles: `
    header,
    h2 {
      margin-block: 1.5rem 0.75rem;
    }

    .chart {
      margin-block-end: 0.75rem;
    }

    .tools {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
      margin-block-end: 0.75rem;
    }

    .sort {
      display: flex;
      gap: 0.5rem;
      margin-inline-start: auto;
    }
  `,
})
export default class Wallets {
  private readonly api = inject(Api)
  private readonly dialogs = inject(TuiDialogService)
  private readonly router = inject(Router)
  private readonly route = inject(ActivatedRoute)
  private readonly i18n = inject(I18n)

  protected readonly display = inject(Display)
  protected readonly sorts = SORTS
  protected readonly label = ({ $implicit }: { $implicit: WalletType }) =>
    this.i18n.t(TYPES[$implicit].label)
  protected readonly summary = resource({ loader: () => this.api.summary() })
  protected readonly price = computed(() => {
    const prices = this.summary.value()?.prices ?? []

    return (
      prices.find(price => price.currency === this.display.currency()) ??
      prices[0]
    )
  })
  protected readonly archived = signal(false)
  protected readonly split = computed(() =>
    walletSplit(this.summary.value()?.wallets ?? []),
  )
  private readonly refresh = interval(60_000)
    .pipe(takeUntilDestroyed())
    .subscribe(() => this.summary.reload())
  protected readonly selected = computed(() =>
    WALLET_TYPES.filter(type => (this.type() ?? '').split(',').includes(type)),
  )
  protected readonly present = computed(() =>
    WALLET_TYPES.filter(type =>
      this.summary.value()?.wallets.some(wallet => wallet.type === type),
    ),
  )
  protected readonly count = (type: WalletType) =>
    this.summary.value()?.wallets.filter(wallet => wallet.type === type)
      .length ?? 0
  protected readonly wallets = computed(() => {
    const names = new Intl.Collator(this.i18n.language(), {
      numeric: true,
      sensitivity: 'base',
    })
    const compare: Record<Sort, (a: Wallet, b: Wallet) => number> = {
      name: (a, b) => names.compare(a.name, b.name),
      sats: (a, b) => a.sats - b.sats,
      updated: (a, b) => (a.updated ?? '').localeCompare(b.updated ?? ''),
    }
    const direction = this.display.descending() ? -1 : 1
    const types = this.selected()

    return (this.summary.value()?.wallets ?? [])
      .filter(wallet => !types.length || types.includes(wallet.type))
      .sort(
        (a, b) =>
          direction * compare[this.display.sort()](a, b) ||
          names.compare(a.name, b.name),
      )
  })
  protected readonly groups = computed((wallets = this.wallets()) => ({
    counted: wallets.filter(wallet => !wallet.archived && !wallet.excluded),
    excluded: wallets.filter(wallet => !wallet.archived && wallet.excluded),
    archived: wallets.filter(wallet => wallet.archived),
  }))
  // Every wallet the total counts, whatever the filter.
  protected readonly counted = computed(
    () =>
      this.summary.value()?.wallets.filter(wallet => !wallet.excluded) ?? [],
  )
  protected readonly mixed = computed(
    () =>
      new Set(
        this.counted()
          .filter(wallet => wallet.sats > 0)
          .map(wallet => wallet.type),
      ).size > 1,
  )
  protected readonly subtotal = computed(() =>
    this.wallets()
      .filter(wallet => !wallet.excluded)
      .reduce((total, wallet) => total + wallet.sats, 0),
  )

  public readonly type = input<string>()

  protected filter(types: readonly WalletType[]) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { type: types.join(',') || null },
      replaceUrl: true,
    })
  }

  protected add() {
    this.dialogs
      .open<number>(WALLET_DIALOG, { data: null })
      .subscribe(id => this.router.navigate(['/wallets', id]))
  }
}

import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  resource,
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import { TuiCell, TuiLink, TuiLoader, TuiTitle } from '@taiga-ui/core'
import { TuiPagination, TuiSegmented } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { CURRENCIES, type Currency } from '../../../../../shared/api'
import { i18nPipe } from '../../i18n/i18n'
import { MoneyPipe } from '../../pipes/fiat'
import { Api } from '../../services/api'

const PAGE = 30

@Component({
  imports: [
    FormsModule,
    MoneyPipe,
    RouterLink,
    TuiBlockStatus,
    TuiCardLarge,
    TuiCell,
    TuiHeader,
    TuiLink,
    TuiLoader,
    TuiPagination,
    TuiSegmented,
    TuiTitle,
    i18nPipe,
  ],
  template: `
    <header tuiHeader>
      <hgroup tuiTitle>
        <p tuiCaption>
          <a tuiLink routerLink="/settings">{{ 'Settings' | i18n }}</a>
        </p>
        <h1>{{ 'Price history' | i18n }}</h1>
        <p tuiSubtitle>
          {{
            'The closing price of one bitcoin on each UTC day, as CoinCounter keeps it.'
              | i18n
          }}
        </p>
      </hgroup>
    </header>
    @if (coverage.hasValue()) {
      <tui-segmented size="s" [attr.aria-label]="'Currency' | i18n">
        @for (row of coverage.value(); track row.currency) {
          <label>
            <input
              type="radio"
              name="currency"
              [value]="row.currency"
              [ngModel]="selected()"
              (ngModelChange)="choose($event)"
            />
            {{ row.currency }}
          </label>
        }
      </tui-segmented>
      @if (covered(); as kept) {
        @if (kept.first && kept.last) {
          <p class="kept">
            {{
              '{first} to {last}'
                | i18n: { first: kept.first, last: kept.last }
            }}&nbsp;·
            {{ 'Days kept: {count}' | i18n: { count: kept.days } }}
            @if (kept.derived) {
              &nbsp;· {{ 'Derived: {count}' | i18n: { count: kept.derived } }}
            }
          </p>
        }
      }
    }
    @if (coverage.error() || record.error()) {
      <tui-block-status>
        <h2>{{ 'Something went wrong.' | i18n }}</h2>
      </tui-block-status>
    } @else if (record.value(); as days) {
      @if (days.length) {
        <section tuiCardLarge="compact" appearance="floating">
          @for (day of shown(); track day.day) {
            <div tuiCell>
              <span tuiTitle>
                <time [attr.datetime]="day.day">{{ day.day }}</time>
                <span tuiSubtitle>
                  {{
                    day.derived
                      ? ('USD at the ECB rate' | i18n)
                      : day.exchanges.join(', ')
                  }}
                </span>
              </span>
              <b>{{ day.price | money: selected() }}</b>
            </div>
          }
        </section>
        @if (pages() > 1) {
          <tui-pagination [length]="pages()" [(index)]="page" />
        }
      } @else {
        <tui-block-status>
          <h2>{{ 'No prices kept yet' | i18n }}</h2>
        </tui-block-status>
      }
    } @else {
      <tui-loader size="l" />
    }
  `,
  styles: `
    header {
      margin-block: 1.5rem 1rem;
    }

    .kept {
      color: var(--tui-text-secondary);
    }

    tui-pagination {
      margin-block-start: 1rem;
    }
  `,
})
export default class Prices {
  private readonly api = inject(Api)
  private readonly router = inject(Router)
  private readonly route = inject(ActivatedRoute)

  protected readonly coverage = resource({ loader: () => this.api.history() })
  protected readonly selected = computed<Currency>(
    () =>
      CURRENCIES.find(code => code === this.currency()) ??
      this.coverage.value()?.find(row => row.tracked)?.currency ??
      'USD',
  )
  protected readonly covered = computed(() =>
    this.coverage.value()?.find(row => row.currency === this.selected()),
  )
  protected readonly record = resource({
    params: () => this.selected(),
    loader: ({ params }) => this.api.dailyPrices(params),
  })
  protected readonly page = linkedSignal({
    source: this.selected,
    computation: () => 0,
  })
  protected readonly pages = computed(() =>
    Math.ceil((this.record.value()?.length ?? 0) / PAGE),
  )
  protected readonly shown = computed(
    () =>
      this.record
        .value()
        ?.slice(this.page() * PAGE, (this.page() + 1) * PAGE) ?? [],
  )

  public readonly currency = input<string>()

  protected choose(currency: Currency) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { currency },
      replaceUrl: true,
    })
  }
}

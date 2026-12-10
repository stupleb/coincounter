import { Component, computed, inject, resource } from '@angular/core'
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { RouterLink } from '@angular/router'
import {
  TuiButton,
  TuiCell,
  TuiIcon,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiAvatar, TuiSegmented } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { interval, switchMap } from 'rxjs'
import { CostBasisCard } from '../../components/cost-basis'
import { i18nPipe } from '../../i18n/i18n'
import { Api } from '../../services/api'
import { Display } from '../../services/display'

@Component({
  imports: [
    CostBasisCard,
    FormsModule,
    RouterLink,
    TuiAvatar,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiCell,
    TuiHeader,
    TuiIcon,
    TuiLoader,
    TuiSegmented,
    TuiTitle,
    i18nPipe,
  ],
  template: `
    <header tuiHeader>
      <hgroup tuiTitle>
        <h1>{{ 'Fiat' | i18n }}</h1>
      </hgroup>
      @if (prices().length > 1) {
        <aside tuiAccessories>
          <tui-segmented size="s" [attr.aria-label]="'Currency' | i18n">
            @for (price of prices(); track price.currency) {
              <label>
                <input
                  type="radio"
                  name="fiat-currency"
                  [value]="price.currency"
                  [ngModel]="currency()"
                  (ngModelChange)="display.currency.set($event)"
                />
                {{ price.currency }}
              </label>
            }
          </tui-segmented>
        </aside>
      }
    </header>
    @if (summary.error()) {
      <tui-block-status>
        <h2>{{ 'Something went wrong.' | i18n }}</h2>
        <button tuiButton type="button" (click)="summary.reload()">
          {{ 'Try again' | i18n }}
        </button>
      </tui-block-status>
    } @else if (summary.value(); as summary) {
      <app-cost-basis [series]="summary.series" [pricing]="summary.pricing" />
      <section tuiCardLarge="compact" appearance="floating">
        <a tuiCell routerLink="/fiat/prices">
          <span appearance="secondary" tuiAvatar="@tui.history"></span>
          <span tuiTitle>
            {{ 'Price history' | i18n }}
            <span tuiSubtitle>
              {{
                'The closing price of one bitcoin on each UTC day, as CoinCounter keeps it.'
                  | i18n
              }}
            </span>
          </span>
          <tui-icon icon="@tui.chevron-right" />
        </a>
      </section>
    } @else {
      <tui-loader size="l" />
    }
  `,
  styles: `
    header {
      margin-block: 1.5rem 0.75rem;
    }

    [tuiCardLarge] {
      margin-block-start: 1.5rem;
    }
  `,
})
export default class Fiat {
  private readonly api = inject(Api)

  protected readonly display = inject(Display)
  protected readonly summary = resource({ loader: () => this.api.summary() })
  private readonly refresh = toObservable(
    computed(() => this.summary.hasValue() && this.summary.value().pricing),
  )
    .pipe(
      switchMap(pricing => interval(pricing ? 2_000 : 60_000)),
      takeUntilDestroyed(),
    )
    .subscribe(() => this.summary.reload())
  protected readonly prices = computed(() =>
    this.summary.hasValue() ? this.summary.value().prices : [],
  )
  protected readonly currency = computed(
    () =>
      this.prices().find(price => price.currency === this.display.currency())
        ?.currency ?? this.prices()[0]?.currency,
  )
}

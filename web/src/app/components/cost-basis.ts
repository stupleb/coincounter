import { Component, computed, inject, input } from '@angular/core'
import { TuiCell, TuiLoader, TuiTitle } from '@taiga-ui/core'
import { TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import type { Series } from '../../../../shared/api'
import { costBasis } from '../../../../shared/cost'
import { after } from '../../../../shared/days'
import { I18n, i18nPipe } from '../i18n/i18n'
import { Display } from '../services/display'

const HIDDEN = '••••••'

// The total's average-cost basis and gains, in the chart's currency or the first tracked one.
@Component({
  selector: 'app-cost-basis',
  imports: [TuiCardLarge, TuiCell, TuiHeader, TuiLoader, TuiTitle, i18nPipe],
  template: `
    @if (pricing() || basis()) {
      <h2 tuiHeader="h6">{{ 'Cost basis' | i18n }}</h2>
      <section tuiCardLarge="compact" appearance="floating">
        @if (pricing()) {
          <tui-loader [textContent]="'Fetching past prices…' | i18n" />
        } @else if (basis(); as basis) {
          <div tuiCell="s">
            <span tuiTitle>{{ 'Average cost' | i18n }}</span>
            <b>
              {{ '{amount} per BTC' | i18n: { amount: money(basis.average) } }}
            </b>
          </div>
          <div tuiCell="s">
            <span tuiTitle>{{ 'Cost' | i18n }}</span>
            <b>{{ money(basis.cost) }}</b>
          </div>
          <div tuiCell="s">
            <span tuiTitle>{{ 'Unrealized gain' | i18n }}</span>
            <b>
              {{ money(basis.gain, true) }}
              @if (basis.cost > 0) {
                ({{ percent(basis.gain / basis.cost) }})
              }
            </b>
          </div>
          <div tuiCell="s">
            <span tuiTitle>{{ 'Realized gain' | i18n }}</span>
            <b>{{ money(basis.realized, true) }}</b>
          </div>
          <p tuiSubtitle>
            {{
              'Each rise in the total counts as bought, and each fall as sold, at the closing price of that day in {currency}.'
                | i18n: { currency: currency() }
            }}
          </p>
          @if (estimatedBefore(); as day) {
            <p tuiSubtitle>
              {{
                "No price is known before {day}, so coins held earlier count as bought at that day's close."
                  | i18n: { day }
              }}
            </p>
          }
        }
      </section>
    }
  `,
  styles: `
    :host {
      display: block;
      margin-block-end: 0.75rem;
    }

    h2 {
      margin-block: 1.5rem 0.75rem;
    }

    b {
      white-space: nowrap;
    }

    p {
      margin: 0.5rem 0 0;
    }
  `,
})
export class CostBasisCard {
  private readonly i18n = inject(I18n)
  private readonly display = inject(Display)

  private readonly fiat = computed(() => {
    const { fiat } = this.series()

    return (
      fiat.find(({ currency }) => currency === this.display.currency()) ??
      fiat[0]
    )
  })

  protected readonly currency = computed(() => this.fiat()?.currency ?? 'USD')
  protected readonly basis = computed(() => {
    const fiat = this.fiat()

    return fiat && costBasis(this.series().sats, fiat.prices)
  })
  protected readonly estimatedBefore = computed(() => {
    const { from, sats } = this.series()
    const first = this.fiat()?.prices.findIndex(price => price !== null) ?? -1

    return first > 0 && sats.slice(0, first).some(total => total > 0)
      ? after(from, first)
      : null
  })

  public readonly series = input.required<Series>()
  public readonly pricing = input(false)

  protected money(amount: number, signed = false) {
    return this.display.hidden()
      ? HIDDEN
      : new Intl.NumberFormat(this.i18n.language(), {
          style: 'currency',
          currency: this.currency(),
          signDisplay: signed ? 'exceptZero' : 'auto',
        }).format(amount)
  }

  protected percent(share: number) {
    return this.display.hidden()
      ? HIDDEN
      : new Intl.NumberFormat(this.i18n.language(), {
          style: 'percent',
          maximumFractionDigits: 1,
          signDisplay: 'exceptZero',
        }).format(share)
  }
}

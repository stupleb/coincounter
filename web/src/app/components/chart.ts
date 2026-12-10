import { Component, computed, inject, input, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TuiAxes, TuiChartHint, TuiLineChart } from '@taiga-ui/addon-charts'
import { TUI_BREAKPOINT, type TuiPoint } from '@taiga-ui/core'
import { TuiSegmented } from '@taiga-ui/kit'
import { TuiCardLarge, tuiCardOptionsProvider } from '@taiga-ui/layout'
import type { Series } from '../../../../shared/api'
import { after } from '../../../../shared/days'
import { I18n, i18nPipe } from '../i18n/i18n'
import { AmountPipe } from '../pipes/amount'
import { FiatPipe } from '../pipes/fiat'
import { Display } from '../services/display'

const RANGES = [
  { days: 30, label: '1M' },
  { days: 91, label: '3M' },
  { days: 365, label: '1Y' },
] as const

// Taiga's line chart makes one hover target per point.
const POINTS = 366

const tick = (top: number) => {
  const power = 10 ** Math.floor(Math.log10(top / 4))

  return [1, 2, 2.5, 3, 4, 5, 6, 8, 10]
    .map(step => step * power)
    .find(step => step * 4 > top)
}

@Component({
  selector: 'section[appChart]',
  imports: [
    AmountPipe,
    FiatPipe,
    FormsModule,
    TuiAxes,
    TuiChartHint,
    TuiLineChart,
    TuiSegmented,
    i18nPipe,
  ],
  hostDirectives: [TuiCardLarge],
  providers: [tuiCardOptionsProvider({ appearance: 'floating' })],
  template: `
    <header>
      @if (ranges().length) {
        <tui-segmented size="s" [attr.aria-label]="'Range' | i18n">
          @for (range of ranges(); track range.days) {
            <label>
              <input
                type="radio"
                name="chart-range"
                [value]="range.days"
                [(ngModel)]="days"
              />
              {{ range.label | i18n }}
            </label>
          }
          <label>
            <input
              type="radio"
              name="chart-range"
              [value]="0"
              [(ngModel)]="days"
            />
            {{ 'All' | i18n }}
          </label>
        </tui-segmented>
      }
      @if (series().fiat.length) {
        <tui-segmented size="s" [attr.aria-label]="'Unit' | i18n">
          <label>
            <input
              type="radio"
              name="chart-unit"
              value=""
              [ngModel]="currency()"
              (ngModelChange)="display.currency.set($event)"
            />
            {{ display.unit() === 'sats' ? 'sats' : 'BTC' }}
          </label>
          @for (fiat of series().fiat; track fiat.currency) {
            <label>
              <input
                type="radio"
                name="chart-unit"
                [value]="fiat.currency"
                [ngModel]="currency()"
                (ngModelChange)="display.currency.set($event)"
              />
              {{ fiat.currency }}
            </label>
          }
        </tui-segmented>
      }
    </header>
    <tui-axes
      [axisXLabels]="xLabels()"
      [axisYLabels]="yLabels()"
      [horizontalLines]="4"
      [verticalLines]="xLabels().length - 1"
    >
      <tui-line-chart
        [filled]="true"
        [height]="4"
        [tuiHintContent]="hint"
        [value]="points()"
        [width]="shown().length - 1"
      />
    </tui-axes>
    <ng-template #hint let-point>
      @if (shown()[point[0]]; as day) {
        <time [attr.datetime]="day.day">{{ day.day }}</time>
        <br />
        <b>{{ day.sats | amount }}</b>
        @if (day.quotes.length) {
          <br />
          {{ day.sats | fiat: day.quotes }}
        }
      }
    </ng-template>
  `,
  styles: `
    header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 0.5rem;
    }

    tui-axes {
      block-size: 12rem;
    }

    tui-line-chart {
      color: var(--cc-amber);
    }
  `,
})
export class Chart {
  private readonly breakpoint = inject(TUI_BREAKPOINT)
  private readonly i18n = inject(I18n)

  protected readonly display = inject(Display)
  protected readonly days = signal(0)
  protected readonly currency = computed(() => {
    const currency = this.display.currency()

    return this.series().fiat.some(fiat => fiat.currency === currency)
      ? currency
      : ''
  })
  protected readonly ranges = computed(() =>
    RANGES.filter(range => range.days < this.series().sats.length),
  )
  protected readonly shown = computed(() => {
    const { from, sats, fiat } = this.series()
    const start = Math.max(sats.length - (this.days() || sats.length), 0)
    const step = Math.ceil((sats.length - start) / POINTS)
    const indexes = [start]

    for (let index = sats.length - 1; index > start; index -= step) {
      indexes.splice(1, 0, index)
    }

    return indexes.map(index => ({
      day: after(from, index),
      sats: sats[index] ?? 0,
      quotes: fiat.flatMap(({ currency, prices }) => {
        const price = prices[index]

        return price ? [{ currency, price }] : []
      }),
    }))
  })
  protected readonly values = computed(() =>
    this.shown().map(({ sats, quotes }) => {
      const currency = this.currency()
      const price = quotes.find(quote => quote.currency === currency)?.price

      return currency ? (price ? (sats / 1e8) * price : Number.NaN) : sats
    }),
  )
  protected readonly step = computed(
    () => tick(Math.max(...this.values().map(value => value || 0), 0)) || 1,
  )
  // Axis steps, not raw amounts: some browsers don't paint SVG at the scale of sats.
  protected readonly points = computed(() =>
    this.values().map((value, index): TuiPoint => [index, value / this.step()]),
  )
  protected readonly yLabels = computed(() => {
    const currency = this.currency()
    const format = currency
      ? new Intl.NumberFormat(this.i18n.language(), {
          style: 'currency',
          currency,
          notation: 'compact',
        })
      : new Intl.NumberFormat(this.i18n.language(), {
          notation: this.display.unit() === 'sats' ? 'compact' : 'standard',
          maximumFractionDigits: 8,
        })

    return [0, 1, 2, 3, 4].map(line =>
      this.display.hidden()
        ? ''
        : format.format(
            currency || this.display.unit() === 'sats'
              ? line * this.step()
              : (line * this.step()) / 1e8,
          ),
    )
  })
  protected readonly xLabels = computed(() => {
    const shown = this.shown()
    const sections = Math.min(
      this.breakpoint() === 'mobile' ? 1 : 4,
      shown.length - 1,
    )

    return Array.from(
      { length: sections + 1 },
      (_, line) =>
        shown[Math.round((line * (shown.length - 1)) / sections)]?.day ?? '',
    )
  })

  public readonly series = input.required<Series>({ alias: 'appChart' })
}

import { Component, computed, inject, input } from '@angular/core'
import { TuiChartHint, TuiPieChart } from '@taiga-ui/addon-charts'
import { TuiButton, TuiHint } from '@taiga-ui/core'
import { I18n, i18nPipe } from '../i18n/i18n'
import { AmountPipe } from '../pipes/amount'
import { Display } from '../services/display'
import type { Part, WalletSplit } from '../utils/wallet-split'

@Component({
  selector: 'app-wallet-split',
  imports: [
    AmountPipe,
    TuiButton,
    TuiChartHint,
    TuiHint,
    TuiPieChart,
    i18nPipe,
  ],
  template: `
    @if (display.split() === 'pie') {
      <tui-pie-chart
        size="xl"
        [style]="slices()"
        [tuiHintContent]="hint"
        [value]="values()"
      />
      <ul>
        @for (part of split().parts; track $index) {
          <li>
            <span class="swatch" [style.background]="part.color"></span>
            <span class="name">{{ name(part) }}</span>
            <span class="share">{{ share(part) }}</span>
          </li>
        }
      </ul>
    } @else {
      <div class="bar" role="img" [attr.aria-label]="label()">
        @for (part of split().parts; track $index) {
          <span
            [style.background]="part.color"
            [style.flex-grow]="part.sats / split().total"
            [tuiHint]="hint"
            [tuiHintContext]="{ $implicit: $index }"
          ></span>
        }
      </div>
    }
    <button
      tuiIconButton
      appearance="flat-grayscale"
      size="xs"
      type="button"
      [iconStart]="
        display.split() === 'pie' ? '@tui.chart-bar-stacked' : '@tui.chart-pie'
      "
      (click)="display.split.set(display.split() === 'pie' ? 'bar' : 'pie')"
    >
      {{
        (display.split() === 'pie' ? 'Show as a bar' : 'Show as a pie chart')
          | i18n
      }}
    </button>
    <ng-template #hint let-index>
      @if (split().parts[index]; as part) {
        <b>{{ name(part) }}</b>
        <br />
        {{ part.sats | amount }} · {{ share(part) }}
      }
    </ng-template>
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      margin-block-end: 0.75rem;
    }

    :host:has(tui-pie-chart) {
      align-items: flex-start;
      flex-wrap: wrap;
      gap: 1.5rem;
    }

    .bar {
      display: flex;
      flex: 1;
      gap: 2px;
      block-size: 0.5rem;
      border-radius: 0.25rem;
      overflow: hidden;
    }

    .bar span {
      min-inline-size: 0;
    }

    ul {
      display: grid;
      flex: 1;
      grid-template-columns: auto 1fr auto;
      align-content: center;
      align-self: center;
      gap: 0.5rem 0.75rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      display: contents;
    }

    .swatch {
      inline-size: 0.625rem;
      block-size: 0.625rem;
      align-self: center;
      border-radius: 100%;
    }

    .name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .share {
      color: var(--tui-text-secondary);
      font-variant-numeric: tabular-nums;
      text-align: end;
    }
  `,
})
export class WalletSplitChart {
  private readonly i18n = inject(I18n)

  protected readonly display = inject(Display)
  protected readonly values = computed(() =>
    this.split().parts.map(part => part.sats),
  )
  protected readonly slices = computed(() =>
    Object.fromEntries(
      this.split().parts.map((part, index) => [
        `--tui-chart-categorical-${String(index).padStart(2, '0')}`,
        part.color,
      ]),
    ),
  )
  protected readonly label = computed(() =>
    this.i18n.t('Split of the total: {parts}', {
      parts: this.split()
        .parts.map(part => `${this.name(part)} ${this.share(part)}`)
        .join(', '),
    }),
  )

  public readonly split = input.required<WalletSplit>()

  protected name(part: Part) {
    return part.name ?? this.i18n.t('Other wallets')
  }

  protected share(part: Part) {
    const percent = new Intl.NumberFormat(this.i18n.language(), {
      style: 'percent',
      maximumFractionDigits: 1,
    })
    const share = part.sats / this.split().total

    return share < 0.001 ? `< ${percent.format(0.001)}` : percent.format(share)
  }
}

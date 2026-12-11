import { Component, computed, inject, input } from '@angular/core'
import { TuiCell, TuiTitle } from '@taiga-ui/core'
import { TuiAvatar, TuiProgressBar } from '@taiga-ui/kit'
import { TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import type { Wallet, WalletType } from '../../../../shared/api'
import { I18n, i18nPipe } from '../i18n/i18n'
import { AmountPipe } from '../pipes/amount'
import { Display, MASK } from '../services/display'
import { TYPES } from '../utils/wallet-types'

// How the total splits between wallet types, largest first.
@Component({
  selector: 'app-allocation',
  imports: [
    AmountPipe,
    TuiAvatar,
    TuiCardLarge,
    TuiCell,
    TuiHeader,
    TuiProgressBar,
    TuiTitle,
    i18nPipe,
  ],
  template: `
    <h2 tuiHeader="h6">{{ 'By wallet type' | i18n }}</h2>
    <section tuiCardLarge="compact" appearance="floating">
      @for (part of parts(); track part.type) {
        <div tuiCell>
          <span
            appearance="secondary"
            [tuiAvatar]="types[part.type].icon"
          ></span>
          <span tuiTitle class="name">
            {{ types[part.type].label | i18n }}
            <progress
              tuiProgressBar
              size="xs"
              color="var(--cc-purple)"
              [max]="total()"
              [value]="part.sats"
            ></progress>
          </span>
          <span tuiTitle class="amount">
            <b>{{ part.sats | amount }}</b>
            <span tuiSubtitle>{{ share(part.sats) }}</span>
          </span>
        </div>
      }
    </section>
  `,
  styles: `
    h2 {
      margin-block: 1.5rem 0.75rem;
    }

    .name {
      flex: 1;
    }

    .amount {
      flex: none;
      text-align: end;
    }

    b {
      white-space: nowrap;
    }

    :host-context(tui-root._mobile) [tuiAvatar] {
      display: none;
    }
  `,
})
export class Allocation {
  private readonly i18n = inject(I18n)
  private readonly display = inject(Display)

  protected readonly types = TYPES
  protected readonly total = computed(() =>
    this.wallets().reduce((total, wallet) => total + wallet.sats, 0),
  )
  protected readonly parts = computed(() => {
    const sums = new Map<WalletType, number>()

    for (const { type, sats } of this.wallets()) {
      sums.set(type, (sums.get(type) ?? 0) + sats)
    }

    return [...sums]
      .filter(([, sats]) => sats > 0)
      .map(([type, sats]) => ({ type, sats }))
      .sort((a, b) => b.sats - a.sats)
  })

  // The wallets counted in the total.
  public readonly wallets = input.required<readonly Wallet[]>()

  protected share(sats: number) {
    const percent = new Intl.NumberFormat(this.i18n.language(), {
      style: 'percent',
      maximumFractionDigits: 1,
    })
    const share = sats / this.total()

    return this.display.hidden()
      ? MASK
      : share < 0.001
        ? `< ${percent.format(0.001)}`
        : percent.format(share)
  }
}

import { Component, input } from '@angular/core'
import { TuiCell, TuiTitle } from '@taiga-ui/core'
import { TuiAvatar } from '@taiga-ui/kit'
import type { Price, Wallet } from '../../../../../shared/api'
import { i18nPipe } from '../../i18n/i18n'
import { AmountPipe } from '../../pipes/amount'
import { FiatPipe } from '../../pipes/fiat'
import { TYPES } from '../../utils/wallet-types'

@Component({
  selector: 'a[appWallet]',
  imports: [AmountPipe, FiatPipe, TuiAvatar, TuiTitle, i18nPipe],
  hostDirectives: [TuiCell],
  template: `
    <span appearance="secondary" [tuiAvatar]="types[wallet().type].icon"></span>
    <span tuiTitle>
      <span>
        @if (color(); as color) {
          <span class="swatch" [style.background]="color"></span>
        }
        {{ wallet().name }}
      </span>
      <span tuiSubtitle>
        <span>
          {{ types[wallet().type].label | i18n }}
          @if (wallet().watch) {
            · {{ 'watch-only' | i18n }}
          }
          @if (wallet().node) {
            · {{ 'LND node' | i18n }}
          }
          @if (wallet().updated; as day) {
            ·
            <time [attr.datetime]="day">
              {{ 'updated {day}' | i18n: { day } }}
            </time>
          }
        </span>
      </span>
    </span>
    <span tuiTitle class="amount">
      <b>{{ wallet().sats | amount }}</b>
      @if (price(); as price) {
        <span tuiSubtitle>{{ wallet().sats | fiat: price }}</span>
      }
    </span>
  `,
  styles: `
    .swatch {
      display: inline-block;
      inline-size: 0.5rem;
      block-size: 0.5rem;
      margin-inline-end: 0.375rem;
      border-radius: 100%;
      vertical-align: 0.0625rem;
    }

    .amount {
      flex: none;
      text-align: end;
    }

    b,
    time {
      white-space: nowrap;
    }

    :host-context(tui-root._mobile) [tuiAvatar] {
      display: none;
    }
  `,
})
export class WalletRow {
  protected readonly types = TYPES

  public readonly wallet = input.required<Wallet>({ alias: 'appWallet' })
  public readonly price = input<Price>()
  public readonly color = input<string>()
}

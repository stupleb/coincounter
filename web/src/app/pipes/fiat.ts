import { inject, Pipe, type PipeTransform } from '@angular/core'
import { TuiDay } from '@taiga-ui/cdk'
import type { Currency, Price } from '../../../../shared/api'
import { I18n } from '../i18n/i18n'
import { Display, MASK } from '../services/display'

// Lines break between currencies, never before a separator.
const SEPARATOR = '\u00a0· '

export type Quote = Pick<Price, 'currency' | 'price'>

const money = (language: string, currency: Currency, value: number) =>
  new Intl.NumberFormat(language, { style: 'currency', currency }).format(value)

@Pipe({ name: 'money', pure: false })
export class MoneyPipe implements PipeTransform {
  private readonly i18n = inject(I18n)

  transform(value: number, currency: Currency): string {
    return money(this.i18n.language(), currency, value)
  }
}

// What an amount of sats is worth at each price.
@Pipe({ name: 'fiat', pure: false })
export class FiatPipe implements PipeTransform {
  private readonly display = inject(Display)
  private readonly i18n = inject(I18n)

  transform(sats: number, prices: Quote | readonly Quote[]): string {
    return this.display.hidden()
      ? MASK
      : [prices]
          .flat()
          .map(price =>
            money(
              this.i18n.language(),
              price.currency,
              (sats / 1e8) * price.price,
            ),
          )
          .join(SEPARATOR)
  }
}

// The price of one bitcoin in each currency.
@Pipe({ name: 'rate', pure: false })
export class RatePipe implements PipeTransform {
  private readonly i18n = inject(I18n)

  transform(prices: readonly Price[]): string {
    return `1 BTC = ${prices
      .map(price => money(this.i18n.language(), price.currency, price.price))
      .join(SEPARATOR)}${SEPARATOR}`
  }
}

// A time today as HH:MM, an earlier one with its day.
@Pipe({ name: 'when', pure: false })
export class WhenPipe implements PipeTransform {
  private readonly i18n = inject(I18n)

  transform(iso: string): string {
    const date = new Date(iso)
    const day = TuiDay.fromLocalNativeDate(date)
    const time = new Intl.DateTimeFormat(this.i18n.language(), {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(date)

    return day.daySame(TuiDay.currentLocal()) ? time : `${day.toJSON()} ${time}`
  }
}

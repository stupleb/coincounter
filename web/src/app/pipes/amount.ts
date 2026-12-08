import { inject, Pipe, type PipeTransform } from '@angular/core'
import { TUI_NUMBER_FORMAT } from '@taiga-ui/core'
import { Display } from '../services/display'

// Formats from whole sats, so no amount ever passes through a fraction.
@Pipe({ name: 'amount', pure: false })
export class AmountPipe implements PipeTransform {
  private readonly display = inject(Display)
  private readonly format = inject(TUI_NUMBER_FORMAT)

  transform(sats: number, signed = false): string {
    if (this.display.hidden()) return '••••••'

    const { decimalSeparator, thousandSeparator } = this.format()
    const group = (digits: number) =>
      String(digits).replace(/\B(?=(\d{3})+(?!\d))/g, thousandSeparator)
    const size = Math.abs(sats)
    const fraction = size % 1e8
    const sign = sats < 0 ? '−' : signed && sats > 0 ? '+' : ''

    return this.display.unit() === 'sats'
      ? `${sign}${group(size)} sats`
      : `${sign}${group((size - fraction) / 1e8)}${decimalSeparator}${String(fraction).padStart(8, '0')} BTC`
  }
}

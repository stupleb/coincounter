import { inject, Pipe, type PipeTransform } from '@angular/core'
import { TUI_NUMBER_FORMAT } from '@taiga-ui/core'
import { Display } from '../services/display'

const HIDDEN = '••••••'

const group = (digits: number, separator: string) =>
  String(digits).replace(/\B(?=(\d{3})+(?!\d))/g, separator)

// Formats from whole sats, so no amount ever passes through a fraction.
@Pipe({ name: 'amount', pure: false })
export class AmountPipe implements PipeTransform {
  private readonly display = inject(Display)
  private readonly format = inject(TUI_NUMBER_FORMAT)

  transform(sats: number, signed = false): string {
    if (this.display.hidden()) return HIDDEN

    const { decimalSeparator, thousandSeparator } = this.format()
    const size = Math.abs(sats)
    const fraction = size % 1e8
    const sign = sats < 0 ? '−' : signed && sats > 0 ? '+' : ''

    return this.display.unit() === 'sats'
      ? `${sign}${group(size, thousandSeparator)} sats`
      : `${sign}${group((size - fraction) / 1e8, thousandSeparator)}${decimalSeparator}${String(fraction).padStart(8, '0')} BTC`
  }
}

// Formats a Lightning amount from whole millisats.
@Pipe({ name: 'msat', pure: false })
export class MsatPipe implements PipeTransform {
  private readonly display = inject(Display)
  private readonly format = inject(TUI_NUMBER_FORMAT)

  transform(msat: number): string {
    if (this.display.hidden()) return HIDDEN

    const { decimalSeparator, thousandSeparator } = this.format()
    const [whole, places, unit] =
      this.display.unit() === 'sats' ? [1e3, 3, 'sats'] : [1e11, 11, 'BTC']
    const fraction = msat % whole

    return `${group((msat - fraction) / whole, thousandSeparator)}${decimalSeparator}${String(fraction).padStart(places, '0')} ${unit}`
  }
}

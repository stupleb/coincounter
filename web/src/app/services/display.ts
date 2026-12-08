import { computed, effect, inject, Injectable, signal } from '@angular/core'
import { WA_LOCAL_STORAGE } from '@ng-web-apis/common'
import { TUI_NUMBER_FORMAT } from '@taiga-ui/core'

export type Unit = 'btc' | 'sats'

const UNIT = 'coincounter.unit'
const HIDDEN = 'coincounter.hidden'

// How this browser shows amounts.
@Injectable({ providedIn: 'root' })
export class Display {
  private readonly storage = inject(WA_LOCAL_STORAGE)

  readonly unit = signal<Unit>(
    this.storage?.getItem(UNIT) === 'sats' ? 'sats' : 'btc',
  )
  readonly hidden = signal(this.storage?.getItem(HIDDEN) === 'true')

  constructor() {
    effect(() => {
      this.storage?.setItem(UNIT, this.unit())
      this.storage?.setItem(HIDDEN, String(this.hidden()))
    })
  }

  toSats(amount: number) {
    return Math.round(this.unit() === 'btc' ? amount * 1e8 : amount)
  }

  fromSats(sats: number) {
    return this.unit() === 'btc' ? sats / 1e8 : sats
  }
}

// Amount fields take 8 decimals in BTC and none in sats.
export const AMOUNT_FORMAT = {
  provide: TUI_NUMBER_FORMAT,
  useFactory: () => {
    const parent = inject(TUI_NUMBER_FORMAT, { skipSelf: true })
    const { unit } = inject(Display)

    return computed(() => ({
      ...parent(),
      precision: unit() === 'btc' ? 8 : 0,
    }))
  },
}

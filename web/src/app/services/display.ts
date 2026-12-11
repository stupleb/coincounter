import { computed, effect, inject, Injectable, signal } from '@angular/core'
import { WA_LOCAL_STORAGE } from '@ng-web-apis/common'
import { TUI_NUMBER_FORMAT } from '@taiga-ui/core'
import { CURRENCIES, type Currency } from '../../../../shared/api'

export type Unit = 'btc' | 'sats'
export type Sort = 'name' | 'sats' | 'updated'
export type Split = 'bar' | 'pie'

const UNIT = 'coincounter.unit'
const HIDDEN = 'coincounter.hidden'
const SORT = 'coincounter.sort'
const DESCENDING = 'coincounter.descending'
const CURRENCY = 'coincounter.currency'
const SPLIT = 'coincounter.split'
const SORTS: readonly Sort[] = ['name', 'sats', 'updated']

export const MASK = '••••••'

// How this browser shows amounts and private details, and orders wallets.
@Injectable({ providedIn: 'root' })
export class Display {
  private readonly storage = inject(WA_LOCAL_STORAGE)

  readonly unit = signal<Unit>(
    this.storage?.getItem(UNIT) === 'sats' ? 'sats' : 'btc',
  )
  readonly hidden = signal(this.storage?.getItem(HIDDEN) === 'true')
  readonly sort = signal<Sort>(
    SORTS.find(sort => sort === this.storage?.getItem(SORT)) ?? 'name',
  )
  readonly descending = signal(this.storage?.getItem(DESCENDING) === 'true')
  readonly currency = signal<Currency | ''>(
    CURRENCIES.find(currency => currency === this.storage?.getItem(CURRENCY)) ??
      '',
  )
  readonly split = signal<Split>(
    this.storage?.getItem(SPLIT) === 'pie' ? 'pie' : 'bar',
  )

  mask(text: string) {
    return this.hidden() ? MASK : text
  }

  constructor() {
    effect(() => {
      this.storage?.setItem(UNIT, this.unit())
      this.storage?.setItem(HIDDEN, String(this.hidden()))
      this.storage?.setItem(SORT, this.sort())
      this.storage?.setItem(DESCENDING, String(this.descending()))
      this.storage?.setItem(CURRENCY, this.currency())
      this.storage?.setItem(SPLIT, this.split())
    })
  }

  // Names start A to Z; amounts and dates start with the largest and newest.
  sortBy(sort: Sort) {
    this.sort.set(sort)
    this.descending.set(sort !== 'name')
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

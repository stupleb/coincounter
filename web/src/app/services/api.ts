import { HttpClient } from '@angular/common/http'
import { inject, Injectable } from '@angular/core'
import { firstValueFrom } from 'rxjs'
import type {
  BalanceFields,
  Coverage,
  Currency,
  DailyPrice,
  ImportPlan,
  MoveFields,
  NewWallet,
  Session,
  Settings,
  Summary,
  WalletFields,
  WalletPage,
} from '../../../../shared/api'

@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient)

  session() {
    return this.call<Session>('GET', '/session')
  }

  login(password: string) {
    return this.call<Session>('POST', '/login', { password })
  }

  logout() {
    return this.call<Session>('POST', '/logout')
  }

  summary() {
    return this.call<Summary>('GET', '/summary')
  }

  wallet(id: number) {
    return this.call<WalletPage>('GET', `/wallets/${id}`)
  }

  addWallet(wallet: NewWallet) {
    return this.call<{ id: number }>('POST', '/wallets', wallet)
  }

  saveWallet(id: number, wallet: WalletFields) {
    return this.call('PUT', `/wallets/${id}`, wallet)
  }

  deleteWallet(id: number) {
    return this.call('DELETE', `/wallets/${id}`)
  }

  addBalance(wallet: number, balance: BalanceFields) {
    return this.call('POST', `/wallets/${wallet}/balances`, balance)
  }

  saveBalance(id: number, balance: BalanceFields) {
    return this.call('PUT', `/balances/${id}`, balance)
  }

  deleteBalance(id: number) {
    return this.call('DELETE', `/balances/${id}`)
  }

  addMove(move: MoveFields) {
    return this.call('POST', '/moves', move)
  }

  saveMove(id: number, move: MoveFields) {
    return this.call('PUT', `/moves/${id}`, move)
  }

  deleteMove(id: number) {
    return this.call('DELETE', `/moves/${id}`)
  }

  history() {
    return this.call<Coverage[]>('GET', '/history')
  }

  importCsv(csv: string, apply = false) {
    return firstValueFrom(
      this.http.post<ImportPlan>(`/api/import${apply ? '?apply' : ''}`, csv, {
        headers: { 'content-type': 'text/csv' },
      }),
    )
  }

  dailyPrices(currency: Currency) {
    return this.call<DailyPrice[]>('GET', `/history/${currency}`)
  }

  settings() {
    return this.call<Settings>('GET', '/settings')
  }

  saveSettings(settings: Settings) {
    return this.call('PUT', '/settings', settings)
  }

  private call<T = null>(method: string, path: string, body?: unknown) {
    return firstValueFrom(this.http.request<T>(method, `/api${path}`, { body }))
  }
}

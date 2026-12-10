import { HttpClient } from '@angular/common/http'
import { inject, Injectable, signal } from '@angular/core'
import { firstValueFrom } from 'rxjs'
import type {
  ActivityPage,
  BalanceFields,
  Channel,
  ChannelFields,
  Coverage,
  Currency,
  DailyPrice,
  ElectrumCheck,
  ElectrumSettings,
  ImportPlan,
  LabelsImport,
  LndCheck,
  LndConnection,
  MoveFields,
  NewWallet,
  NotificationsPage,
  Session,
  Settings,
  SettingsPage,
  Summary,
  WalletFields,
  WalletPage,
  WatchFields,
  WatchPreview,
  WatchScript,
} from '../../../../shared/api'

@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient)
  // The server's build at this page's first reply.
  private build: string | null = null

  // Whether a later reply came from another build, so this page runs an older app than the server.
  readonly updated = signal(false)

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

  watchWallet(id: number, fields: WatchFields) {
    return this.call('PUT', `/wallets/${id}/watch`, fields)
  }

  followNode(id: number) {
    return this.call('PUT', `/wallets/${id}/node`)
  }

  checkLnd() {
    return this.call<LndCheck>('POST', '/lnd/check')
  }

  saveLnd(connection: LndConnection) {
    return this.call<LndCheck>('PUT', '/lnd', connection)
  }

  forgetLnd() {
    return this.call('DELETE', '/lnd')
  }

  sync(id: number) {
    return this.call('POST', `/wallets/${id}/sync`)
  }

  previewWatch(key: string, script: WatchScript) {
    return this.call<WatchPreview>('POST', '/watch/preview', { key, script })
  }

  checkElectrum(settings: Omit<ElectrumSettings, 'fingerprint'>) {
    return this.call<ElectrumCheck>('POST', '/electrum/check', settings)
  }

  importCsv(csv: string, apply = false) {
    return firstValueFrom(
      this.http.post<ImportPlan>(`/api/import${apply ? '?apply' : ''}`, csv, {
        headers: { 'content-type': 'text/csv' },
      }),
    )
  }

  saveLabel(txid: string, label: string) {
    return this.call('PUT', `/labels/${txid}`, { label })
  }

  importLabels(jsonl: string) {
    return firstValueFrom(
      this.http.post<LabelsImport>('/api/labels', jsonl, {
        headers: { 'content-type': 'application/jsonl' },
      }),
    )
  }

  dailyPrices(currency: Currency) {
    return this.call<DailyPrice[]>('GET', `/history/${currency}`)
  }

  settings() {
    return this.call<SettingsPage>('GET', '/settings')
  }

  saveSettings(settings: Settings) {
    return this.call('PUT', '/settings', settings)
  }

  activity(before?: number) {
    return this.call<ActivityPage>(
      'GET',
      before ? `/activity?before=${before}` : '/activity',
    )
  }

  seen(id: number) {
    return this.call('POST', '/activity/seen', { id })
  }

  notifications() {
    return this.call<NotificationsPage>('GET', '/notifications')
  }

  saveChannel<C extends Channel>(channel: C, fields: ChannelFields<C>) {
    return this.call('PUT', `/notifications/${channel}`, fields)
  }

  nostrKey() {
    return this.call<{ nsec: string }>('GET', '/notifications/nostr/key')
  }

  removeChannel(channel: Channel) {
    return this.call('DELETE', `/notifications/${channel}`)
  }

  private async call<T = null>(method: string, path: string, body?: unknown) {
    const response = await firstValueFrom(
      this.http.request<T>(method, `/api${path}`, {
        body,
        observe: 'response',
      }),
    )
    const build = response.headers.get('x-coincounter-build')

    if (build) {
      this.build ??= build

      if (build !== this.build) this.updated.set(true)
    }

    return response.body as T
  }
}

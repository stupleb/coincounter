import {
  Component,
  computed,
  DOCUMENT,
  inject,
  input,
  resource,
  signal,
} from '@angular/core'
import { HttpErrorResponse } from '@angular/common/http'
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop'
import { Router, RouterLink } from '@angular/router'
import {
  TuiButton,
  TuiCell,
  TuiDataList,
  TuiDialogService,
  TuiDropdown,
  TuiHint,
  TuiLink,
  TuiLoader,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TUI_CONFIRM,
  TuiAvatar,
  TuiBadge,
  TuiButtonLoading,
} from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { filter, interval, switchMap } from 'rxjs'
import {
  SMALL_DEPOSIT,
  type BalanceEntry,
  type Entry,
  type MoveEntry,
  type TxEntry,
  type Wallet,
} from '../../../../../shared/api'
import { Chart } from '../../components/chart'
import { WALLET_DIALOG } from '../../components/wallet-dialog'
import { I18n, i18nPipe, type i18nKey, type Params } from '../../i18n/i18n'
import { AmountPipe, MsatPipe } from '../../pipes/amount'
import { FiatPipe, WhenPipe } from '../../pipes/fiat'
import { Actions } from '../../services/actions'
import { Api } from '../../services/api'
import { Display } from '../../services/display'
import { escape } from '../../utils/html'
import { TYPES } from '../../utils/wallet-types'
import { EXPLORERS, explorerAt } from '../../utils/explorers'
import { SCRIPTS } from '../../utils/watch-scripts'
import { BALANCE_DIALOG } from './balance-dialog'
import { LABEL_DIALOG } from './label-dialog'
import { MOVE_DIALOG } from './move-dialog'

@Component({
  imports: [
    AmountPipe,
    Chart,
    FiatPipe,
    MsatPipe,
    RouterLink,
    TuiAvatar,
    TuiBadge,
    TuiBlockStatus,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiCell,
    TuiDataList,
    TuiDropdown,
    TuiHint,
    TuiHeader,
    TuiLink,
    TuiLoader,
    TuiNotification,
    TuiTitle,
    WhenPipe,
    i18nPipe,
  ],
  template: `
    @if (missing()) {
      <tui-block-status>
        <h2>{{ 'Not found' | i18n }}</h2>
        <a tuiButton routerLink="/wallets">{{ 'All wallets' | i18n }}</a>
      </tui-block-status>
    } @else if (page.error(); as error) {
      <tui-block-status>
        <h2>{{ i18n.explain(error) }}</h2>
        <a tuiButton routerLink="/wallets">{{ 'All wallets' | i18n }}</a>
      </tui-block-status>
    } @else if (page.value(); as page) {
      @let wallet = page.wallet;
      <header tuiHeader>
        <hgroup tuiTitle>
          <p tuiCaption>
            <a tuiLink routerLink="/wallets">{{ 'All wallets' | i18n }}</a>
          </p>
          <h1>{{ wallet.name }}</h1>
          <p tuiSubtitle>
            {{ types[wallet.type].label | i18n }}
            @if (wallet.excluded) {
              <span tuiBadge appearance="tag">
                {{ 'Not counted' | i18n }}
              </span>
            }
            @if (wallet.archived) {
              <span tuiBadge appearance="tag">{{ 'Archived' | i18n }}</span>
            }
            @if (wallet.watch) {
              <span tuiBadge appearance="tag">{{ 'Watch-only' | i18n }}</span>
            }
            @if (wallet.node) {
              <span tuiBadge appearance="tag">{{ 'LND node' | i18n }}</span>
            }
          </p>
        </hgroup>
        <aside tuiAccessories>
          <button
            tuiIconButton
            appearance="flat-grayscale"
            type="button"
            iconStart="@tui.pencil"
            (click)="edit(wallet)"
          >
            {{ 'Edit wallet' | i18n }}
          </button>
          <button
            tuiIconButton
            appearance="flat-grayscale"
            type="button"
            [iconStart]="
              wallet.archived ? '@tui.archive-restore' : '@tui.archive'
            "
            (click)="archive(wallet)"
          >
            {{
              (wallet.archived ? 'Unarchive wallet' : 'Archive wallet') | i18n
            }}
          </button>
          @if (wallet.archived || !wallet.updated) {
            <button
              tuiIconButton
              appearance="flat-grayscale"
              type="button"
              iconStart="@tui.trash"
              (click)="remove(wallet)"
            >
              {{ 'Delete wallet' | i18n }}
            </button>
          }
        </aside>
      </header>
      <p tuiHeader="h3" class="g-headline">{{ wallet.sats | amount }}</p>
      @if (page.prices.length) {
        <p tuiSubtitle>{{ wallet.sats | fiat: page.prices }}</p>
      }
      @if (wallet.node; as node) {
        @if (node.syncedAt) {
          <p tuiSubtitle>
            {{
              'On-chain {onchain} · Lightning {lightning}'
                | i18n
                  : {
                      onchain: (node.onchain | amount),
                      lightning: page.msat
                        ? (node.lightningMsat | msat)
                        : (node.lightning | amount),
                    }
            }}
          </p>
        }
      }
      @if (wallet.watch?.pending; as pending) {
        <p tuiSubtitle>
          {{ 'Pending: {amount}' | i18n: { amount: (pending | amount: true) } }}
        </p>
      }
      @if (wallet.notes) {
        <p>{{ display.mask(wallet.notes) }}</p>
      }
      @if (wallet.watch; as watch) {
        <p class="watch">
          {{ scripts[watch.script] | i18n }} ·
          @if (watch.multisig; as multisig) {
            {{ '{threshold} of {keys}' | i18n: multisig }} ·
          }
          @let first =
            (watch.script === 'addr'
              ? 'Address: {address}'
              : 'First address: {address}'
            ) | i18n: { address: display.mask(watch.first) };
          @if (
            !display.hidden() && watch.syncedAt && !watch.error && explorer();
            as explorer
          ) {
            <a
              tuiLink
              target="_blank"
              rel="noreferrer"
              [href]="explorer.url + '/address/' + watch.first"
              [title]="explorers[explorer.name] | i18n"
            >
              {{ first }}
            </a>
          } @else {
            {{ first }}
          }
        </p>
      }
      @if (wallet.watch ?? wallet.node; as watch) {
        @if (watch.error) {
          <div tuiNotification appearance="negative">
            {{ i18n.say(watch.error) }}
          </div>
        }
        <p class="actions">
          <button
            tuiButton
            appearance="secondary"
            type="button"
            iconStart="@tui.refresh-cw"
            [loading]="syncing()"
            (click)="sync(wallet.id)"
          >
            {{ 'Sync now' | i18n }}
          </button>
          <span class="synced">
            @if (watch.syncedAt; as at) {
              {{ 'Synced {time}' | i18n: { time: (at | when) } }}
            } @else if (!watch.error) {
              {{ 'Syncing…' | i18n }}
            }
          </span>
        </p>
      } @else {
        <p class="actions">
          <button
            tuiButton
            type="button"
            iconStart="@tui.plus"
            (click)="balance(wallet.id, null)"
          >
            {{ 'New balance' | i18n }}
          </button>
          <button
            tuiButton
            appearance="secondary"
            type="button"
            iconStart="@tui.arrow-right-left"
            (click)="move(wallet.id, null)"
          >
            {{ 'Move' | i18n }}
          </button>
        </p>
      }
      @if (page.series.sats.length > 1) {
        <section class="chart" [appChart]="page.series"></section>
      }
      <h2 tuiHeader="h6">{{ 'History' | i18n }}</h2>
      <section tuiCardLarge="compact" appearance="floating">
        @for (entry of page.entries; track key(entry)) {
          <div tuiCell>
            <span appearance="secondary" [tuiAvatar]="icon(entry)"></span>
            <span tuiTitle>
              <span>
                {{ describe(entry) }}
                @if (small(entry)) {
                  <span
                    tuiBadge
                    appearance="warning"
                    size="s"
                    [tuiHint]="
                      'Very small deposits are sometimes sent to link your coins together. Leave this one unspent, or spend it on its own.'
                        | i18n
                    "
                  >
                    {{ 'Small deposit' | i18n }}
                  </span>
                }
              </span>
              <span tuiSubtitle>
                <span>
                  <time [attr.datetime]="entry.day">{{ entry.day }}</time>
                  @if (
                    (entry.kind === 'move' || entry.kind === 'tx') && entry.fee
                  ) {
                    · {{ 'fee {fee}' | i18n: { fee: (entry.fee | amount) } }}
                  }
                  @if (entry.kind === 'tx') {
                    ·
                    @if (!display.hidden() && explorer(); as explorer) {
                      <a
                        tuiLink
                        target="_blank"
                        rel="noreferrer"
                        [href]="explorer.url + '/tx/' + entry.txid"
                        [title]="explorers[explorer.name] | i18n"
                      >
                        <code>{{ entry.txid.slice(0, 8) }}…</code>
                      </a>
                    } @else {
                      <code>
                        {{ display.mask(entry.txid.slice(0, 8) + '…') }}
                      </code>
                    }
                    @if (entry.label) {
                      · {{ display.mask(entry.label) }}
                    }
                  } @else if (entry.kind === 'node') {
                    ·
                    {{
                      'On-chain {onchain} · Lightning {lightning}'
                        | i18n
                          : {
                              onchain: (entry.onchain | amount),
                              lightning: page.msat
                                ? (entry.lightningMsat | msat)
                                : (entry.lightning | amount),
                            }
                    }}
                  } @else if (entry.note) {
                    · {{ display.mask(entry.note) }}
                  }
                </span>
              </span>
            </span>
            <span tuiTitle class="change">
              {{ entry.change | amount: true }}
              <span tuiSubtitle>{{ entry.after | amount }}</span>
            </span>
            @if (entry.kind === 'tx') {
              <button
                tuiIconButton
                appearance="flat-grayscale"
                size="s"
                type="button"
                iconStart="@tui.tag"
                (click)="label(entry)"
              >
                {{ 'Label' | i18n }}
              </button>
            } @else if (entry.kind === 'balance' || entry.kind === 'move') {
              <button
                tuiIconButton
                appearance="flat-grayscale"
                size="s"
                type="button"
                iconStart="@tui.ellipsis-vertical"
                tuiDropdown
                tuiDropdownAuto
                tuiDropdownAlign="end"
              >
                {{ 'Actions' | i18n }}
                <tui-data-list *tuiDropdown="let close">
                  <button
                    tuiOption
                    iconStart="@tui.pencil"
                    (click)="
                      close();
                      entry.kind === 'balance'
                        ? balance(wallet.id, entry)
                        : move(wallet.id, entry)
                    "
                  >
                    {{ 'Edit' | i18n }}
                  </button>
                  <button
                    tuiOption
                    iconStart="@tui.trash"
                    (click)="close(); forget(entry)"
                  >
                    {{ 'Delete' | i18n }}
                  </button>
                </tui-data-list>
              </button>
            }
          </div>
        } @empty {
          <tui-block-status>
            <h3>{{ 'No history yet' | i18n }}</h3>
            @if (wallet.watch) {
              {{ 'Its transactions appear here once they confirm.' | i18n }}
            } @else if (wallet.node) {
              {{
                'Its balance appears here after the first reading from the node.'
                  | i18n
              }}
            } @else {
              {{
                'Add a balance, or move bitcoin in from another wallet.' | i18n
              }}
            }
          </tui-block-status>
        }
      </section>
    } @else {
      <tui-loader size="l" />
    }
  `,
  styles: `
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }

    .chart {
      margin-block-end: 0.75rem;
    }

    .change {
      flex: none;
      text-align: end;
    }

    .watch {
      margin: 0;
      color: var(--tui-text-secondary);
      overflow-wrap: anywhere;
    }

    .actions {
      align-items: center;
    }

    .synced {
      color: var(--tui-text-secondary);
    }

    time {
      white-space: nowrap;
    }

    :host-context(tui-root._mobile) [tuiAvatar] {
      display: none;
    }
  `,
})
export default class WalletView {
  private readonly api = inject(Api)
  private readonly actions = inject(Actions)
  private readonly dialogs = inject(TuiDialogService)
  private readonly router = inject(Router)
  protected readonly display = inject(Display)

  protected readonly i18n = inject(I18n)
  private readonly document = inject(DOCUMENT)
  protected readonly types = TYPES
  protected readonly scripts = SCRIPTS
  protected readonly explorers = EXPLORERS
  protected readonly syncing = signal(false)
  protected readonly page = resource({
    params: () => Number(this.id()),
    loader: ({ params }) => this.api.wallet(params),
  })
  protected readonly missing = computed(() => {
    const error = this.page.error()

    return (
      error instanceof HttpErrorResponse && [400, 404].includes(error.status)
    )
  })
  protected readonly explorer = computed(() =>
    explorerAt(
      this.page.hasValue() ? this.page.value().explorer : null,
      this.document.location,
    ),
  )
  private readonly firstReading = computed(() => {
    const wallet = this.page.hasValue() ? this.page.value().wallet : null
    const sync = wallet?.watch ?? wallet?.node

    return !!sync && !sync.syncedAt && !sync.error
  })
  private readonly refresh = toObservable(this.firstReading)
    .pipe(
      switchMap(waiting => interval(waiting ? 2_000 : 60_000)),
      takeUntilDestroyed(),
    )
    .subscribe(() => this.page.reload())

  public readonly id = input('')

  protected key(entry: Entry) {
    return entry.kind === 'tx'
      ? entry.txid
      : entry.kind === 'node'
        ? entry.day
        : entry.kind + entry.id
  }

  protected small(entry: Entry) {
    return (
      entry.kind === 'tx' &&
      entry.change > 0 &&
      entry.change < SMALL_DEPOSIT &&
      !this.display.hidden()
    )
  }

  protected icon(entry: Entry) {
    return entry.kind === 'balance' || entry.kind === 'node'
      ? '@tui.scale'
      : entry.change < 0
        ? '@tui.arrow-up-right'
        : '@tui.arrow-down-left'
  }

  protected describe(entry: Entry) {
    if (entry.kind === 'node') return this.i18n.t('Balance from LND')

    if (entry.kind === 'balance') return this.i18n.t('Balance set')

    if (!entry.other) {
      return this.i18n.t(entry.change < 0 ? 'Sent' : 'Received')
    }

    return this.i18n.t(
      entry.change < 0 ? 'Moved to {wallet}' : 'Moved from {wallet}',
      { wallet: entry.other.name },
    )
  }

  protected async sync(wallet: number) {
    this.syncing.set(true)
    await this.actions.run(() => this.api.sync(wallet))
    this.syncing.set(false)
    this.page.reload()
  }

  protected balance(wallet: number, entry: BalanceEntry | null) {
    this.dialogs
      .open<boolean>(BALANCE_DIALOG, { data: { wallet, entry } })
      .subscribe(() => this.page.reload())
  }

  protected label(entry: TxEntry) {
    this.dialogs
      .open<boolean>(LABEL_DIALOG, { data: entry })
      .subscribe(() => this.page.reload())
  }

  protected async move(from: number, entry: MoveEntry | null) {
    const { wallets } = await this.api.summary()

    this.dialogs
      .open<boolean>(MOVE_DIALOG, { data: { from, entry, wallets } })
      .subscribe(() => this.page.reload())
  }

  protected edit(wallet: Wallet) {
    this.dialogs
      .open<number>(WALLET_DIALOG, { data: wallet })
      .subscribe(() => this.page.reload())
  }

  protected async archive({
    id,
    watch,
    node,
    sats,
    updated,
    ...fields
  }: Wallet) {
    if (
      await this.actions.run(() =>
        this.api.saveWallet(id, { ...fields, archived: !fields.archived }),
      )
    ) {
      this.page.reload()
    }
  }

  protected remove(wallet: Wallet) {
    this.confirm(
      'Delete {wallet}?',
      { wallet: wallet.name },
      wallet.updated
        ? 'Its history goes with it, and every past total that counted it changes. To keep a copy, export a CSV in Settings first.'
        : null,
    ).subscribe(async () => {
      if (await this.actions.run(() => this.api.deleteWallet(wallet.id))) {
        await this.router.navigateByUrl('/wallets')
      }
    })
  }

  protected forget(entry: BalanceEntry | MoveEntry) {
    this.confirm('Delete this entry?').subscribe(async () => {
      await this.actions.run(() =>
        entry.kind === 'balance'
          ? this.api.deleteBalance(entry.id)
          : this.api.deleteMove(entry.id),
      )
      this.page.reload()
    })
  }

  private confirm(
    label: i18nKey,
    params?: Params,
    content: i18nKey | null = null,
  ) {
    return this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: escape(this.i18n.t(label, params)),
        size: 's',
        data: {
          content: content && escape(this.i18n.t(content)),
          yes: this.i18n.t('Delete'),
          no: this.i18n.t('Cancel'),
        },
      })
      .pipe(filter(Boolean))
  }
}

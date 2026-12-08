import { Component, inject, input, resource } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { Router, RouterLink } from '@angular/router'
import {
  TuiButton,
  TuiCell,
  TuiDataList,
  TuiDialogService,
  TuiDropdown,
  TuiLink,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'
import { TUI_CONFIRM, TuiAvatar, TuiBadge } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { filter, interval } from 'rxjs'
import type {
  BalanceEntry,
  Entry,
  MoveEntry,
  Wallet,
} from '../../../../../shared/api'
import { Chart } from '../../components/chart'
import { WALLET_DIALOG } from '../../components/wallet-dialog'
import { I18n, i18nPipe, type i18nKey, type Params } from '../../i18n/i18n'
import { AmountPipe } from '../../pipes/amount'
import { FiatPipe } from '../../pipes/fiat'
import { Actions } from '../../services/actions'
import { Api } from '../../services/api'
import { escape } from '../../utils/html'
import { TYPES } from '../../utils/wallet-types'
import { BALANCE_DIALOG } from './balance-dialog'
import { MOVE_DIALOG } from './move-dialog'

@Component({
  imports: [
    AmountPipe,
    Chart,
    FiatPipe,
    RouterLink,
    TuiAvatar,
    TuiBadge,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiCell,
    TuiDataList,
    TuiDropdown,
    TuiHeader,
    TuiLink,
    TuiLoader,
    TuiTitle,
    i18nPipe,
  ],
  template: `
    @if (page.error()) {
      <tui-block-status>
        <h2>{{ 'Not found' | i18n }}</h2>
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
            iconStart="@tui.trash"
            (click)="remove(wallet)"
          >
            {{ 'Delete wallet' | i18n }}
          </button>
        </aside>
      </header>
      <p tuiHeader="h3" class="g-headline">{{ wallet.sats | amount }}</p>
      @if (page.prices.length) {
        <p tuiSubtitle>{{ wallet.sats | fiat: page.prices }}</p>
      }
      @if (wallet.notes) {
        <p>{{ wallet.notes }}</p>
      }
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
      @if (page.series.sats.length > 1) {
        <section class="chart" [appChart]="page.series"></section>
      }
      <h2 tuiHeader="h6">{{ 'History' | i18n }}</h2>
      <section tuiCardLarge="compact" appearance="floating">
        @for (entry of page.entries; track entry.kind + entry.id) {
          <div tuiCell>
            <span
              appearance="secondary"
              [tuiAvatar]="icon(entry, wallet)"
            ></span>
            <span tuiTitle>
              {{ describe(entry, wallet) }}
              <span tuiSubtitle>
                <span>
                  <time [attr.datetime]="entry.day">{{ entry.day }}</time>
                  @if (entry.kind === 'move' && entry.fee) {
                    · {{ 'fee {fee}' | i18n: { fee: (entry.fee | amount) } }}
                  }
                  @if (entry.note) {
                    · {{ entry.note }}
                  }
                </span>
              </span>
            </span>
            <span tuiTitle class="change">
              {{ entry.change | amount: true }}
              <span tuiSubtitle>{{ entry.after | amount }}</span>
            </span>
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
          </div>
        } @empty {
          <tui-block-status>
            <h3>{{ 'No history yet' | i18n }}</h3>
            {{
              'Add a balance, or move bitcoin in from another wallet.' | i18n
            }}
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
  private readonly i18n = inject(I18n)
  private readonly router = inject(Router)

  protected readonly types = TYPES
  protected readonly page = resource({
    params: () => Number(this.id()),
    loader: ({ params }) => this.api.wallet(params),
  })
  private readonly refresh = interval(60_000)
    .pipe(takeUntilDestroyed())
    .subscribe(() => this.page.reload())

  public readonly id = input('')

  protected icon(entry: Entry, wallet: Wallet) {
    return entry.kind === 'balance'
      ? '@tui.scale'
      : entry.from === wallet.id
        ? '@tui.arrow-up-right'
        : '@tui.arrow-down-left'
  }

  protected describe(entry: Entry, wallet: Wallet) {
    return entry.kind === 'balance'
      ? this.i18n.t('Balance set')
      : this.i18n.t(
          entry.from === wallet.id
            ? 'Moved to {wallet}'
            : 'Moved from {wallet}',
          { wallet: entry.other.name },
        )
  }

  protected balance(wallet: number, entry: BalanceEntry | null) {
    this.dialogs
      .open<boolean>(BALANCE_DIALOG, { data: { wallet, entry } })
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

  protected remove(wallet: Wallet) {
    this.confirm('Delete {wallet}?', { wallet: wallet.name }).subscribe(
      async () => {
        if (await this.actions.run(() => this.api.deleteWallet(wallet.id))) {
          await this.router.navigateByUrl('/wallets')
        }
      },
    )
  }

  protected forget(entry: Entry) {
    this.confirm('Delete this entry?').subscribe(async () => {
      await this.actions.run(() =>
        entry.kind === 'balance'
          ? this.api.deleteBalance(entry.id)
          : this.api.deleteMove(entry.id),
      )
      this.page.reload()
    })
  }

  private confirm(label: i18nKey, params?: Params) {
    return this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: escape(this.i18n.t(label, params)),
        size: 's',
        data: {
          yes: this.i18n.t('Delete'),
          no: this.i18n.t('Cancel'),
        },
      })
      .pipe(filter(Boolean))
  }
}

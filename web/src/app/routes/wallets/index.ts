import { NgTemplateOutlet } from '@angular/common'
import { Component, computed, inject, resource, signal } from '@angular/core'
import { Router, RouterLink } from '@angular/router'
import {
  TuiButton,
  TuiDialogService,
  TuiLoader,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiAvatar } from '@taiga-ui/kit'
import { TuiBlockStatus, TuiCardLarge, TuiHeader } from '@taiga-ui/layout'
import { WALLET_DIALOG } from '../../components/wallet-dialog'
import { i18nPipe } from '../../i18n/i18n'
import { AmountPipe } from '../../pipes/amount'
import { Api } from '../../services/api'
import { WalletRow } from './row'

@Component({
  imports: [
    AmountPipe,
    NgTemplateOutlet,
    RouterLink,
    TuiAvatar,
    TuiBlockStatus,
    TuiButton,
    TuiCardLarge,
    TuiHeader,
    TuiLoader,
    TuiTitle,
    WalletRow,
    i18nPipe,
  ],
  template: `
    @if (summary.value(); as summary) {
      <header tuiHeader>
        <hgroup tuiTitle>
          <p tuiCaption>{{ 'Total' | i18n }}</p>
          <h1 class="g-headline">{{ summary.total | amount }}</h1>
        </hgroup>
        <aside tuiAccessories>
          <button tuiButton type="button" iconStart="@tui.plus" (click)="add()">
            {{ 'Add wallet' | i18n }}
          </button>
        </aside>
      </header>
      @if (summary.wallets.length) {
        <ng-container
          *ngTemplateOutlet="list; context: { $implicit: groups().counted }"
        />
        @if (groups().excluded.length) {
          <h2 tuiHeader="h6">{{ 'Not counted in the total' | i18n }}</h2>
          <ng-container
            *ngTemplateOutlet="list; context: { $implicit: groups().excluded }"
          />
        }
        @if (groups().archived.length) {
          <button
            tuiButton
            appearance="flat"
            type="button"
            [iconEnd]="archived() ? '@tui.chevron-up' : '@tui.chevron-down'"
            (click)="archived.set(!archived())"
          >
            {{
              'Archived ({count})' | i18n: { count: groups().archived.length }
            }}
          </button>
          @if (archived()) {
            <ng-container
              *ngTemplateOutlet="
                list;
                context: { $implicit: groups().archived }
              "
            />
          }
        }
      } @else {
        <tui-block-status>
          <span tuiSlot="top" tuiAvatar="@tui.coins" size="xl"></span>
          <h2>{{ 'No wallets yet' | i18n }}</h2>
          {{
            'Add each place you keep bitcoin, with what it holds today.' | i18n
          }}
          <button tuiButton type="button" iconStart="@tui.plus" (click)="add()">
            {{ 'Add wallet' | i18n }}
          </button>
        </tui-block-status>
      }
    } @else if (summary.error()) {
      <tui-block-status>
        <h2>{{ 'Something went wrong.' | i18n }}</h2>
        <button tuiButton type="button" (click)="summary.reload()">
          {{ 'Try again' | i18n }}
        </button>
      </tui-block-status>
    } @else {
      <tui-loader size="l" />
    }
    <ng-template #list let-wallets>
      @if (wallets.length) {
        <section tuiCardLarge="compact" appearance="floating">
          @for (wallet of wallets; track wallet.id) {
            <a [appWallet]="wallet" [routerLink]="['/wallets', wallet.id]"></a>
          }
        </section>
      }
    </ng-template>
  `,
  styles: `
    header,
    h2 {
      margin-block: 1.5rem 0.75rem;
    }
  `,
})
export default class Wallets {
  private readonly api = inject(Api)
  private readonly dialogs = inject(TuiDialogService)
  private readonly router = inject(Router)

  protected readonly summary = resource({ loader: () => this.api.summary() })
  protected readonly archived = signal(false)
  protected readonly groups = computed(
    (wallets = this.summary.value()?.wallets ?? []) => ({
      counted: wallets.filter(wallet => !wallet.archived && !wallet.excluded),
      excluded: wallets.filter(wallet => !wallet.archived && wallet.excluded),
      archived: wallets.filter(wallet => wallet.archived),
    }),
  )

  protected add() {
    this.dialogs
      .open<number>(WALLET_DIALOG, { data: null })
      .subscribe(id => this.router.navigate(['/wallets', id]))
  }
}

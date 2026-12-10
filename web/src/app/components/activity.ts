import { Component, computed, inject, resource, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import {
  TuiButton,
  TuiCell,
  TuiDropdown,
  TuiHint,
  TuiIcon,
  TuiTitle,
} from '@taiga-ui/core'
import { TuiBadge, TuiBadgedContent, TuiBadgeNotification } from '@taiga-ui/kit'
import { interval } from 'rxjs'
import { SMALL_DEPOSIT, type Activity } from '../../../../shared/api'
import { i18nPipe } from '../i18n/i18n'
import { ActivityPipe } from '../pipes/activity'
import { WhenPipe } from '../pipes/fiat'
import { Api } from '../services/api'
import { Display } from '../services/display'

const ICONS: Partial<Record<Activity['kind'], string>> = {
  received: '@tui.arrow-down-left',
  sent: '@tui.arrow-up-right',
  'node-received': '@tui.arrow-down-left',
  'node-sent': '@tui.arrow-up-right',
  'channel-opened': '@tui.link',
  'channel-closed': '@tui.unlink',
  'lightning-received': '@tui.zap',
  'lightning-sent': '@tui.zap',
  'sync-failed': '@tui.triangle-alert',
  'sync-restored': '@tui.refresh-cw',
  'week-summary': '@tui.calendar',
  'month-summary': '@tui.calendar',
  'wallet-archived': '@tui.archive',
  'wallet-unarchived': '@tui.archive-restore',
  imported: '@tui.file-up',
  'labels-imported': '@tui.tag',
  settings: '@tui.settings',
  'lnd-saved': '@tui.settings',
  'lnd-removed': '@tui.settings',
  'channel-saved': '@tui.bell',
  'channel-removed': '@tui.bell',
}

// The bell: what happened, newest first, and how much of it came on its own since last opened.
@Component({
  selector: 'app-activity',
  imports: [
    ActivityPipe,
    TuiBadge,
    TuiBadgedContent,
    TuiBadgeNotification,
    TuiButton,
    TuiCell,
    TuiDropdown,
    TuiHint,
    TuiIcon,
    TuiTitle,
    WhenPipe,
    i18nPipe,
  ],
  template: `
    <tui-badged-content>
      @if (unseen()) {
        <tui-badge-notification size="s" tuiSlot="top">
          {{ unseen() > 99 ? '99+' : unseen() }}
        </tui-badge-notification>
      }
      <button
        tuiIconButton
        appearance="flat-grayscale"
        type="button"
        iconStart="@tui.bell"
        tuiDropdown
        tuiDropdownAuto
        tuiDropdownAlign="end"
        (click)="read()"
      >
        {{ 'Activity' | i18n }}
        <section *tuiDropdown class="stream">
          @for (activity of activities(); track activity.id) {
            <div tuiCell="s">
              <tui-icon [icon]="icons[activity.kind] ?? '@tui.pencil'" />
              <span tuiTitle>
                <span class="text">{{ activity | activity }}</span>
                @if (small(activity)) {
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
                <span tuiSubtitle>{{ activity.at | when }}</span>
              </span>
            </div>
          } @empty {
            <p class="empty">{{ 'Nothing has happened yet.' | i18n }}</p>
          }
          @if (more()) {
            <button
              tuiButton
              appearance="flat"
              size="s"
              type="button"
              (click)="showOlder()"
            >
              {{ 'Show older' | i18n }}
            </button>
          }
        </section>
      </button>
    </tui-badged-content>
  `,
  styles: `
    .stream {
      inline-size: min(26rem, 100vw - 2rem);
      padding: 0.25rem 0.75rem 0.5rem;
    }

    .text {
      white-space: pre-line;
      overflow-wrap: anywhere;
    }

    .empty {
      color: var(--tui-text-secondary);
    }
  `,
})
export class ActivityBell {
  private readonly api = inject(Api)
  private readonly display = inject(Display)
  private readonly older = signal<readonly Activity[]>([])
  private readonly olderMore = signal<boolean | null>(null)
  private readonly page = resource({ loader: () => this.api.activity() })
  private readonly refresh = interval(30_000)
    .pipe(takeUntilDestroyed())
    .subscribe(() => this.page.reload())

  protected readonly icons = ICONS
  protected readonly small = (activity: Activity) =>
    activity.kind === 'received' &&
    activity.sats < SMALL_DEPOSIT &&
    !this.display.hidden()
  protected readonly unseen = computed(() =>
    this.page.hasValue() ? this.page.value().unseen : 0,
  )
  protected readonly activities = computed(() => {
    const latest = this.page.hasValue() ? this.page.value().activities : []
    const last = latest.at(-1)?.id ?? 0

    return [...latest, ...this.older().filter(({ id }) => id < last)]
  })
  protected readonly more = computed(
    () => this.olderMore() ?? (this.page.hasValue() && this.page.value().more),
  )

  protected async read() {
    const newest = this.activities()[0]

    if (newest && this.unseen()) await this.api.seen(newest.id)

    this.page.reload()
  }

  protected async showOlder() {
    const last = this.activities().at(-1)

    if (!last) return

    const page = await this.api.activity(last.id)

    this.older.update(older => [...older, ...page.activities])
    this.olderMore.set(page.more)
  }
}

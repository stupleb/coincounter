import {
  Component,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import {
  TuiButton,
  TuiCheckbox,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiLoader,
  TuiNotification,
  TuiNumberFormat,
  TuiTitle,
} from '@taiga-ui/core'
import {
  TuiButtonLoading,
  TuiCopy,
  TuiInputNumber,
  TuiSegmented,
  TuiTextarea,
  TuiTooltip,
} from '@taiga-ui/kit'
import { TuiCardLarge, TuiForm, TuiHeader } from '@taiga-ui/layout'
import {
  NOTICES,
  type Channel,
  type ChannelFields,
  type Notice,
  type SmtpSecurity,
} from '../../../../../shared/api'
import { I18n, i18nPipe, type i18nKey } from '../../i18n/i18n'
import { WhenPipe } from '../../pipes/fiat'
import { Actions } from '../../services/actions'
import { Api } from '../../services/api'

const NOTICE_LABELS: Record<Notice, i18nKey> = {
  chain: 'A watch-only wallet receives or sends bitcoin',
  node: 'Your LND node receives or sends bitcoin, or opens or closes a channel',
  sync: 'A wallet has not synced for 10 minutes',
  weekly: 'A summary each Monday',
  monthly: 'A summary on the 1st of each month',
}

@Component({
  selector: 'app-notifications',
  imports: [
    FormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiCardLarge,
    TuiCheckbox,
    TuiCopy,
    TuiForm,
    TuiHeader,
    TuiIcon,
    TuiInput,
    TuiInputNumber,
    TuiLabel,
    TuiLoader,
    TuiNotification,
    TuiNumberFormat,
    TuiSegmented,
    TuiTextarea,
    TuiTitle,
    TuiTooltip,
    WhenPipe,
    i18nPipe,
  ],
  template: `
    <section tuiCardLarge appearance="floating" tuiForm="m">
      <header tuiHeader="h6">
        <hgroup tuiTitle>
          <h2>{{ 'Notifications' | i18n }}</h2>
          <p tuiSubtitle>
            {{
              'Watch-only wallets, the wallet following your LND node and sync problems can send you a message. Each wallet can be silenced in its own settings.'
                | i18n
            }}
          </p>
        </hgroup>
      </header>
      @if (page.hasValue()) {
        @let page = this.page.value();
        <tui-segmented>
          @for (option of channels; track option.channel) {
            <label>
              <input
                type="radio"
                name="channel"
                [value]="option.channel"
                [(ngModel)]="channel"
              />
              {{ option.label | i18n }}
              @if (page[option.channel]) {
                <tui-icon icon="@tui.check" />
              }
            </label>
          }
        </tui-segmented>
        @switch (channel()) {
          @case ('email') {
            <tui-textfield>
              <label tuiLabel>{{ 'Send to' | i18n }}</label>
              <input
                tuiInput
                type="email"
                placeholder="you@example.com"
                [(ngModel)]="to"
              />
            </tui-textfield>
            @if (page.smtp; as smtp) {
              <tui-textfield>
                <label tuiLabel>{{ 'Mail server' | i18n }}</label>
                <input tuiInput [readonly]="true" [value]="smtp.host" />
              </tui-textfield>
              <p class="note">
                {{
                  'Set where CoinCounter is installed. On StartOS, change it with the Configure SMTP action.'
                    | i18n
                }}
              </p>
            } @else {
              <tui-textfield>
                <label tuiLabel>{{ 'Mail server' | i18n }}</label>
                <input
                  tuiInput
                  placeholder="smtp.example.com"
                  [(ngModel)]="host"
                />
              </tui-textfield>
              <tui-textfield
                [tuiNumberFormat]="{ precision: 0, thousandSeparator: '' }"
              >
                <label tuiLabel>{{ 'Port' | i18n }}</label>
                <input
                  tuiInputNumber
                  [min]="1"
                  [max]="65535"
                  [(ngModel)]="port"
                />
              </tui-textfield>
              <tui-segmented>
                @for (option of securities; track option.security) {
                  <label>
                    <input
                      type="radio"
                      name="security"
                      [value]="option.security"
                      [(ngModel)]="security"
                    />
                    {{ option.label | i18n }}
                  </label>
                }
              </tui-segmented>
              <tui-textfield>
                <label tuiLabel>{{ 'User name' | i18n }}</label>
                <input tuiInput autocomplete="off" [(ngModel)]="user" />
              </tui-textfield>
              <tui-textfield>
                <label tuiLabel>{{ 'Password' | i18n }}</label>
                <input
                  tuiInput
                  type="password"
                  autocomplete="new-password"
                  [placeholder]="kept(page.email?.secret)"
                  [(ngModel)]="password"
                />
              </tui-textfield>
              <tui-textfield>
                <label tuiLabel>{{ 'From' | i18n }}</label>
                <input
                  tuiInput
                  type="email"
                  placeholder="coincounter@example.com"
                  [(ngModel)]="from"
                />
              </tui-textfield>
            }
          }
          @case ('ntfy') {
            <tui-textfield>
              <label tuiLabel>{{ 'Server' | i18n }}</label>
              <input tuiInput [(ngModel)]="server" />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>{{ 'Topic' | i18n }}</label>
              <input tuiInput autocomplete="off" [(ngModel)]="topic" />
              <tui-icon [tuiTooltip]="topicHelp" />
            </tui-textfield>
            <ng-template #topicHelp>
              {{
                'On a public server, anyone who knows the topic can read its messages, so pick one that is hard to guess, or use your own server.'
                  | i18n
              }}
            </ng-template>
            <tui-textfield>
              <label tuiLabel>{{ 'Access token' | i18n }}</label>
              <input
                tuiInput
                type="password"
                autocomplete="off"
                [placeholder]="kept(page.ntfy?.secret)"
                [(ngModel)]="ntfyToken"
              />
            </tui-textfield>
          }
          @case ('telegram') {
            <tui-textfield>
              <label tuiLabel>{{ 'Bot token' | i18n }}</label>
              <input
                tuiInput
                type="password"
                autocomplete="off"
                [placeholder]="kept(page.telegram?.secret)"
                [(ngModel)]="botToken"
              />
              <tui-icon [tuiTooltip]="botHelp" />
            </tui-textfield>
            <ng-template #botHelp>
              {{
                'Create a bot with @BotFather and send it a message, then enter its token and your chat ID, the number @userinfobot replies with. Messages pass through Telegram.'
                  | i18n
              }}
            </ng-template>
            <tui-textfield>
              <label tuiLabel>{{ 'Chat ID' | i18n }}</label>
              <input tuiInput placeholder="123456789" [(ngModel)]="chat" />
            </tui-textfield>
          }
          @case ('nostr') {
            <tui-textfield>
              <label tuiLabel>{{ 'Your npub' | i18n }}</label>
              <input
                tuiInput
                autocomplete="off"
                placeholder="npub1…"
                [(ngModel)]="npub"
              />
              <tui-icon [tuiTooltip]="npubHelp" />
            </tui-textfield>
            <ng-template #npubHelp>
              {{
                'Messages arrive as encrypted NIP-17 direct messages, which most Nostr apps show.'
                  | i18n
              }}
            </ng-template>
            <tui-textfield>
              <label tuiLabel>{{ 'Relays' | i18n }}</label>
              <textarea
                tuiTextarea
                placeholder="wss://nos.lol"
                [(ngModel)]="relays"
              ></textarea>
              <tui-icon [tuiTooltip]="relaysHelp" />
            </tui-textfield>
            <ng-template #relaysHelp>
              {{
                'One per line. CoinCounter also sends to the relays your npub lists for direct messages. A .onion relay goes through Tor.'
                  | i18n
              }}
            </ng-template>
            <tui-textfield>
              <label tuiLabel>{{ "CoinCounter's npub" | i18n }}</label>
              <input tuiInput [readonly]="true" [value]="page.nostrSender" />
              <tui-icon tuiCopy />
              <tui-icon [tuiTooltip]="senderHelp" />
            </tui-textfield>
            <ng-template #senderHelp>
              {{
                'Each message comes wrapped by a one-time key, so a restricted relay takes it only if it accepts events that tag your npub. This npub signs only the profile that names it CoinCounter.'
                  | i18n
              }}
            </ng-template>
            @if (nsec(); as nsec) {
              <tui-textfield>
                <label tuiLabel>{{ "CoinCounter's nsec" | i18n }}</label>
                <input tuiInput [readonly]="true" [value]="nsec" />
                <tui-icon tuiCopy />
              </tui-textfield>
            } @else {
              <button
                tuiButton
                appearance="flat"
                size="s"
                type="button"
                class="reveal"
                [loading]="revealing()"
                (click)="reveal()"
              >
                {{ 'Show its nsec' | i18n }}
              </button>
            }
          }
        }
        <fieldset>
          <legend>{{ 'Send a message when' | i18n }}</legend>
          @for (notice of notices; track notice) {
            <label tuiLabel>
              <input
                type="checkbox"
                tuiCheckbox
                [ngModel]="sent().includes(notice)"
                (ngModelChange)="pick(notice, $event)"
              />
              {{ labels[notice] | i18n }}
            </label>
          }
        </fieldset>
        @if (problem()) {
          <div tuiNotification appearance="negative">{{ problem() }}</div>
        } @else if (saved(); as saved) {
          @if (saved.error) {
            <div tuiNotification appearance="negative">
              {{ i18n.say(saved.error) }}
            </div>
          } @else if (saved.sentAt) {
            <p class="note">
              {{ 'Last sent {time}' | i18n: { time: (saved.sentAt | when) } }}
            </p>
          }
        }
        <footer>
          @if (saved()) {
            <button
              tuiButton
              appearance="secondary"
              type="button"
              (click)="remove()"
            >
              {{ 'Remove' | i18n }}
            </button>
          }
          <button
            tuiButton
            type="button"
            [loading]="saving()"
            (click)="saveChannel()"
          >
            {{ 'Check and save' | i18n }}
          </button>
        </footer>
      } @else {
        <tui-loader />
      }
    </section>
  `,
  styles: `
    section {
      margin-block-end: 1.5rem;
    }

    .reveal {
      align-self: start;
    }

    .note {
      margin: 0;
      color: var(--tui-text-secondary);
      font: var(--tui-typography-body-s);
    }
  `,
})
export class Notifications {
  private readonly api = inject(Api)
  private readonly actions = inject(Actions)

  protected readonly i18n = inject(I18n)
  protected readonly notices = NOTICES
  protected readonly labels = NOTICE_LABELS
  protected readonly channels = [
    { channel: 'email', label: 'Email' },
    { channel: 'ntfy', label: 'ntfy' },
    { channel: 'telegram', label: 'Telegram' },
    { channel: 'nostr', label: 'Nostr' },
  ] as const
  protected readonly securities = [
    { security: 'starttls', label: 'STARTTLS' },
    { security: 'tls', label: 'TLS' },
    { security: 'none', label: 'None' },
  ] as const
  protected readonly page = resource({
    loader: () => this.api.notifications(),
  })
  protected readonly channel = signal<Channel>('email')
  protected readonly saved = computed(() =>
    this.page.hasValue() ? this.page.value()[this.channel()] : null,
  )
  protected readonly sent = linkedSignal<readonly Notice[]>(
    () => this.saved()?.notices ?? ['chain', 'node', 'sync'],
  )
  protected readonly problem = linkedSignal({
    source: this.channel,
    computation: () => '',
  })
  protected readonly saving = signal(false)

  private readonly email = computed(() =>
    this.page.hasValue() ? this.page.value().email : null,
  )
  private readonly smtp = computed(() => this.email()?.config.smtp ?? null)

  protected readonly to = linkedSignal(() => this.email()?.config.to ?? '')
  protected readonly host = linkedSignal(() => this.smtp()?.host ?? '')
  protected readonly port = linkedSignal(() => this.smtp()?.port ?? 587)
  protected readonly security = linkedSignal<SmtpSecurity>(
    () => this.smtp()?.security ?? 'starttls',
  )
  protected readonly user = linkedSignal(() => this.smtp()?.user ?? '')
  protected readonly password = signal('')
  protected readonly from = linkedSignal(() => this.smtp()?.from ?? '')
  protected readonly server = linkedSignal(() =>
    this.page.hasValue()
      ? (this.page.value().ntfy?.config.server ?? 'https://ntfy.sh')
      : '',
  )
  protected readonly topic = linkedSignal(() =>
    this.page.hasValue() ? (this.page.value().ntfy?.config.topic ?? '') : '',
  )
  protected readonly ntfyToken = signal('')
  protected readonly botToken = signal('')
  protected readonly chat = linkedSignal(() =>
    this.page.hasValue() ? (this.page.value().telegram?.config.chat ?? '') : '',
  )
  protected readonly nsec = signal('')
  protected readonly revealing = signal(false)
  protected readonly npub = linkedSignal(() =>
    this.page.hasValue() ? (this.page.value().nostr?.config.to ?? '') : '',
  )
  protected readonly relays = linkedSignal(() =>
    this.page.hasValue()
      ? (this.page.value().nostr?.config.relays ?? []).join('\n')
      : '',
  )

  protected kept(secret: boolean | undefined) {
    return secret ? this.i18n.t('Leave empty to keep the one saved.') : ''
  }

  protected pick(notice: Notice, on: boolean) {
    this.sent.update(sent =>
      on
        ? NOTICES.filter(one => one === notice || sent.includes(one))
        : sent.filter(one => one !== notice),
    )
  }

  // Sends a test message with what is entered, and keeps it if that went through.
  protected async saveChannel() {
    const channel = this.channel()

    this.saving.set(true)
    this.problem.set('')

    try {
      await this.api.saveChannel(channel, this.fields(channel))
      this.password.set('')
      this.ntfyToken.set('')
      this.botToken.set('')
      this.page.reload()
    } catch (error) {
      this.problem.set(this.i18n.explain(error))
    } finally {
      this.saving.set(false)
    }
  }

  protected async reveal() {
    this.revealing.set(true)

    try {
      this.nsec.set((await this.api.nostrKey()).nsec)
    } catch (error) {
      this.problem.set(this.i18n.explain(error))
    } finally {
      this.revealing.set(false)
    }
  }

  protected async remove() {
    if (await this.actions.run(() => this.api.removeChannel(this.channel()))) {
      this.page.reload()
    }
  }

  private fields(channel: Channel): ChannelFields {
    const common = { notices: this.sent(), language: this.i18n.language() }

    switch (channel) {
      case 'email':
        return {
          ...common,
          config: {
            to: this.to(),
            smtp:
              this.page.hasValue() && this.page.value().smtp
                ? null
                : {
                    host: this.host(),
                    port: this.port(),
                    security: this.security(),
                    user: this.user(),
                    password: this.password(),
                    from: this.from(),
                  },
          },
        }
      case 'ntfy':
        return {
          ...common,
          config: {
            server: this.server(),
            topic: this.topic(),
            token: this.ntfyToken(),
          },
        }
      case 'telegram':
        return {
          ...common,
          config: { token: this.botToken(), chat: this.chat() },
        }
      case 'nostr':
        return {
          ...common,
          config: {
            to: this.npub(),
            relays: this.relays().split(/\s+/).filter(Boolean),
          },
        }
    }
  }
}

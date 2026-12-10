import type {
  ActivityDetail,
  Channel,
  Currency,
  ErrorResponse,
  Notice,
} from './api.ts'
import type { I18nKey } from './i18n/en.ts'

type Say = (
  key: I18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string

// Which notifications an event can be sent as; the rest only show in the stream.
export const NOTICE_OF: Partial<Record<ActivityDetail['kind'], Notice>> = {
  received: 'chain',
  sent: 'chain',
  'node-received': 'node',
  'node-sent': 'node',
  'channel-opened': 'node',
  'channel-closed': 'node',
  'lightning-received': 'node',
  'lightning-sent': 'node',
  'sync-failed': 'sync',
  'sync-restored': 'sync',
  'week-summary': 'weekly',
  'month-summary': 'monthly',
}

// What a transaction says once confirmed, and before.
const TX = {
  received: [
    '{wallet} received {amount}.',
    '{wallet} is receiving {amount}, not yet confirmed.',
  ],
  sent: [
    '{wallet} sent {amount}.',
    '{wallet} is sending {amount}, not yet confirmed.',
  ],
  'node-received': [
    '{wallet} received {amount} on-chain.',
    '{wallet} is receiving {amount} on-chain, not yet confirmed.',
  ],
  'node-sent': [
    '{wallet} sent {amount} on-chain.',
    '{wallet} is sending {amount} on-chain, not yet confirmed.',
  ],
  'channel-opened': [
    '{wallet} opened a channel of {amount}.',
    '{wallet} is opening a channel of {amount}, not yet confirmed.',
  ],
} as const satisfies Record<string, readonly [I18nKey, I18nKey]>

// What happened, in a sentence of the reader's language.
export function describe(
  activity: ActivityDetail & { readonly wallet: string | null },
  say: Say,
  amount: (sats: number, signed?: boolean) => string,
  money: (amount: number, currency: Currency) => string,
  explain: (problem: ErrorResponse) => string,
): string {
  const wallet = activity.wallet ?? ''

  switch (activity.kind) {
    case 'received':
    case 'sent':
    case 'node-received':
    case 'node-sent':
    case 'channel-opened':
      return say(TX[activity.kind][activity.confirmed ? 0 : 1], {
        wallet,
        amount: amount(activity.sats),
      })
    case 'channel-closed':
      return say(
        activity.confirmed
          ? '{wallet} closed a channel.'
          : '{wallet} is closing a channel, not yet confirmed.',
        { wallet },
      )
    case 'lightning-received':
      return say('{wallet} received {amount} over Lightning.', {
        wallet,
        amount: amount(activity.sats),
      })
    case 'lightning-sent':
      return say('{wallet} paid {amount} over Lightning.', {
        wallet,
        amount: amount(activity.sats),
      })
    case 'week-summary':
    case 'month-summary':
      return [
        say(
          activity.kind === 'week-summary'
            ? 'Week to {day}: {amount} in all, {change} over the week.'
            : 'Month to {day}: {amount} in all, {change} over the month.',
          {
            day: activity.to,
            amount: amount(activity.sats),
            change: amount(activity.change, true),
          },
        ),
        activity.value &&
          say('Worth {value}.', {
            value: money(activity.value.amount, activity.value.currency),
          }),
        activity.unsynced.length &&
          say('Not syncing: {wallets}.', {
            wallets: activity.unsynced.join(', '),
          }),
      ]
        .filter(Boolean)
        .join(' ')
    case 'sync-failed':
      return say('{wallet} has not synced for 10 minutes: {problem}', {
        wallet,
        problem: explain(activity.problem),
      })
    case 'sync-restored':
      return say('{wallet} syncs again.', { wallet })
    case 'wallet-added':
      return say('Added {wallet}.', { wallet })
    case 'wallet-edited':
      return say('Edited {wallet}.', { wallet })
    case 'wallet-deleted':
      return say('Deleted {wallet}.', { wallet })
    case 'wallet-archived':
      return say('Archived {wallet}.', { wallet })
    case 'wallet-unarchived':
      return say('Unarchived {wallet}.', { wallet })
    case 'wallet-watched':
      return say('{wallet} now comes from its public key.', { wallet })
    case 'wallet-following':
      return say('{wallet} now follows your LND node.', { wallet })
    case 'balance-added':
      return say('Set {wallet} to {amount} on {day}.', {
        wallet,
        amount: amount(activity.sats),
        day: activity.day,
      })
    case 'balance-edited':
      return say('Changed the balance of {wallet} on {day} to {amount}.', {
        wallet,
        amount: amount(activity.sats),
        day: activity.day,
      })
    case 'balance-deleted':
      return say('Deleted the balance of {wallet} on {day}.', {
        wallet,
        day: activity.day,
      })
    case 'move-added':
      return say('Moved {amount} from {wallet} to {to} on {day}.', {
        wallet,
        to: activity.to,
        amount: amount(activity.sats),
        day: activity.day,
      })
    case 'move-edited':
      return say('Changed the move from {wallet} to {to}: {amount} on {day}.', {
        wallet,
        to: activity.to,
        amount: amount(activity.sats),
        day: activity.day,
      })
    case 'move-deleted':
      return say(
        'Deleted the move of {amount} from {wallet} to {to} on {day}.',
        {
          wallet,
          to: activity.to,
          amount: amount(activity.sats),
          day: activity.day,
        },
      )
    case 'labels-imported':
      return say('Imported {count} labels.', { count: activity.labels })
    case 'imported':
      return say('Imported a file. New entries: {entries}.', {
        entries: activity.entries,
      })
    case 'settings':
      return say('Changed the settings.')
    case 'lnd-saved':
      return say('Set up your LND node.')
    case 'lnd-removed':
      return say('Removed your LND node.')
    case 'channel-saved':
      return say('Set up notifications by {channel}.', {
        channel: channelName(activity.channel, say),
      })
    case 'channel-removed':
      return say('Turned off notifications by {channel}.', {
        channel: channelName(activity.channel, say),
      })
  }
}

const channelName = (channel: Channel, say: Say) =>
  channel === 'email' ? say('email') : channel === 'ntfy' ? 'ntfy' : 'Telegram'

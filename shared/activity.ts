import type { ActivityDetail, Channel, ErrorResponse, Notice } from './api.ts'
import type { I18nKey } from './i18n/en.ts'

type Say = (
  key: I18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string

// Which notifications an event can be sent as; the rest only show in the stream.
export const NOTICE_OF: Partial<Record<ActivityDetail['kind'], Notice>> = {
  received: 'chain',
  sent: 'chain',
  node: 'node',
  'sync-failed': 'sync',
  'sync-restored': 'sync',
}

const sats = (msat: number) => Math.floor(msat / 1000)

// What happened, in a sentence of the reader's language.
export function describe(
  activity: ActivityDetail & { readonly wallet: string | null },
  say: Say,
  amount: (sats: number, signed?: boolean) => string,
  explain: (problem: ErrorResponse) => string,
): string {
  const wallet = activity.wallet ?? ''

  switch (activity.kind) {
    case 'received':
      return say(
        activity.confirmed
          ? '{wallet} received {amount}.'
          : '{wallet} is receiving {amount}, not yet confirmed.',
        { wallet, amount: amount(activity.sats) },
      )
    case 'sent':
      return say(
        activity.confirmed
          ? '{wallet} sent {amount}.'
          : '{wallet} is sending {amount}, not yet confirmed.',
        { wallet, amount: amount(activity.sats) },
      )
    case 'node':
      return say(
        '{wallet}: on-chain {onchain} ({onchainChange}), Lightning {lightning} ({lightningChange}).',
        {
          wallet,
          onchain: amount(activity.onchain),
          onchainChange: amount(activity.onchainChange, true),
          lightning: amount(sats(activity.lightningMsat)),
          lightningChange: amount(
            sats(activity.lightningMsat) -
              sats(activity.lightningMsat - activity.lightningMsatChange),
            true,
          ),
        },
      )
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

import type { I18nKey } from '../../shared/i18n/en.ts'

export type Message = I18nKey

export class Problem extends Error {
  readonly status: number
  readonly params: Readonly<Record<string, string>> | undefined

  // `cause` is for the server's log, never the reply.
  constructor(
    status: number,
    message: Message,
    params?: Readonly<Record<string, string>>,
    cause?: unknown,
  ) {
    super(message, { cause })
    this.status = status
    this.params = params
  }
}

// What went wrong, in English for the server's log, with the cause underneath when there is one.
export function reason(error: unknown): string {
  if (!(error instanceof Error)) return String(error)

  const text =
    error instanceof Problem
      ? error.message.replace(
          /\{(\w+)\}/g,
          (whole, key: string) => error.params?.[key] ?? whole,
        )
      : error.message
  const cause = error.cause

  return cause instanceof Error
    ? `${text} (${(cause as NodeJS.ErrnoException).code ?? cause.message})`
    : text
}

export function fail(
  status: number,
  message: Message,
  params?: Readonly<Record<string, string>>,
): never {
  throw new Problem(status, message, params)
}

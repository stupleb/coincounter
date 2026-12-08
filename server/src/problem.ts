import type { ENGLISH } from '../../web/src/app/i18n/en.ts'

export type Message = keyof typeof ENGLISH

export class Problem extends Error {
  readonly status: number
  readonly params: Readonly<Record<string, string>> | undefined

  constructor(
    status: number,
    message: Message,
    params?: Readonly<Record<string, string>>,
  ) {
    super(message)
    this.status = status
    this.params = params
  }
}

export function fail(
  status: number,
  message: Message,
  params?: Readonly<Record<string, string>>,
): never {
  throw new Problem(status, message, params)
}

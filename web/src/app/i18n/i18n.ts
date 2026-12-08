import { HttpErrorResponse } from '@angular/common/http'
import {
  computed,
  DOCUMENT,
  effect,
  inject,
  Injectable,
  Pipe,
  type PipeTransform,
  signal,
} from '@angular/core'
import { WA_LOCAL_STORAGE, WA_NAVIGATOR } from '@ng-web-apis/common'
import {
  TUI_DEFAULT_NUMBER_FORMAT,
  TUI_NUMBER_FORMAT,
  tuiValidationErrorsProvider,
} from '@taiga-ui/core'
import {
  TUI_LANGUAGE_STORAGE_KEY,
  tuiLanguageSwitcher,
  TuiLanguageSwitcherService,
} from '@taiga-ui/i18n'
import type { ErrorResponse } from '../../../../shared/api'
import { ENGLISH } from './en'
import SPANISH from './es'

export type Language = 'en' | 'es'
export type i18nKey = keyof typeof ENGLISH
export type Dictionary = Record<(typeof ENGLISH)[i18nKey], string>
export type Params = Readonly<Record<string, string | number>>

const TAIGA = { en: 'english', es: 'spanish' } as const

const SEPARATORS = {
  en: { decimalSeparator: '.', thousandSeparator: ',' },
  es: { decimalSeparator: ',', thousandSeparator: '.' },
}

const isKey = (text: unknown): text is i18nKey =>
  typeof text === 'string' && text in ENGLISH

@Injectable({ providedIn: 'root' })
export class I18n {
  private readonly switcher = inject(TuiLanguageSwitcherService)
  private readonly document = inject(DOCUMENT)
  private readonly stored = inject(WA_LOCAL_STORAGE)?.getItem(
    inject(TUI_LANGUAGE_STORAGE_KEY),
  )

  readonly language = signal<Language>(
    this.stored === TAIGA.es ||
      (!this.stored && inject(WA_NAVIGATOR).language.startsWith('es'))
      ? 'es'
      : 'en',
  )

  constructor() {
    this.use(this.language())
    effect(() => {
      this.document.documentElement.lang = this.language()
    })
  }

  use(language: Language) {
    this.language.set(language)
    this.switcher.setLanguage(TAIGA[language])
  }

  t(key: i18nKey, params: Params = {}): string {
    return (this.language() === 'es' ? SPANISH[ENGLISH[key]] : key).replace(
      /\{(\w+)\}/g,
      (match, name: string) => String(params[name] ?? match),
    )
  }

  // What went wrong with a request, in the reader's language.
  explain(error: unknown): string {
    if (error instanceof HttpErrorResponse && !error.status) {
      return this.t('The server could not be reached.')
    }

    return this.say((error instanceof HttpErrorResponse && error.error) || {})
  }

  // A message from the server, in this browser's language.
  say({ error, params }: Partial<ErrorResponse>): string {
    return this.t(isKey(error) ? error : 'Something went wrong.', params)
  }
}

@Pipe({ name: 'i18n', pure: false })
export class i18nPipe implements PipeTransform {
  private readonly i18n = inject(I18n)

  transform(key: i18nKey, params?: Params): string {
    return this.i18n.t(key, params)
  }
}

export const I18N_PROVIDERS = [
  tuiLanguageSwitcher(async language =>
    language === TAIGA.es
      ? import('@taiga-ui/i18n/languages/spanish')
      : import('@taiga-ui/i18n/languages/english'),
  ),
  {
    provide: TUI_NUMBER_FORMAT,
    useFactory: () => {
      const { language } = inject(I18n)

      return computed(() => ({
        ...TUI_DEFAULT_NUMBER_FORMAT,
        ...SEPARATORS[language()],
      }))
    },
  },
  tuiValidationErrorsProvider(() => {
    const i18n = inject(I18n)

    return {
      required: computed(() => i18n.t('Required')),
      maxlength: computed(() => i18n.t('Too long')),
      fee: computed(() => i18n.t('The fee must be less than the amount.')),
    }
  }),
]

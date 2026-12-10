import { HttpErrorResponse } from '@angular/common/http'
import {
  computed,
  DOCUMENT,
  effect,
  inject,
  Injectable,
  Pipe,
  type PipeTransform,
  provideAppInitializer,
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
  type TuiLanguageName,
} from '@taiga-ui/i18n'
import {
  LANGUAGES,
  SEPARATORS,
  type ErrorResponse,
  type Language,
} from '../../../../shared/api'
import {
  ENGLISH,
  type Dictionary,
  type I18nKey,
} from '../../../../shared/i18n/en'

export type i18nKey = I18nKey
export type Params = Readonly<Record<string, string | number>>

const DICTIONARIES = {
  es: () => import('../../../../shared/i18n/es'),
  de: () => import('../../../../shared/i18n/de'),
  pl: () => import('../../../../shared/i18n/pl'),
  fr: () => import('../../../../shared/i18n/fr'),
} satisfies Record<
  Exclude<Language, 'en'>,
  () => Promise<{ default: Dictionary }>
>

const TAIGA = {
  en: 'english',
  es: 'spanish',
  de: 'german',
  pl: 'polish',
  fr: 'french',
} as const satisfies Record<Language, TuiLanguageName>

const isKey = (text: unknown): text is i18nKey =>
  typeof text === 'string' && text in ENGLISH

@Injectable({ providedIn: 'root' })
export class I18n {
  private readonly switcher = inject(TuiLanguageSwitcherService)
  private readonly document = inject(DOCUMENT)
  private readonly stored = inject(WA_LOCAL_STORAGE)?.getItem(
    inject(TUI_LANGUAGE_STORAGE_KEY),
  )

  private readonly dictionary = signal<Dictionary | null>(null)

  readonly language = signal<Language>('en')
  readonly ready = this.use(
    LANGUAGES.find(language =>
      this.stored
        ? this.stored === TAIGA[language]
        : inject(WA_NAVIGATOR).language.startsWith(language),
    ) ?? 'en',
  ).catch(() => this.use('en'))

  constructor() {
    effect(() => {
      this.document.documentElement.lang = this.language()
    })
  }

  async use(language: Language) {
    const dictionary =
      language === 'en' ? null : (await DICTIONARIES[language]()).default

    this.dictionary.set(dictionary)
    this.language.set(language)
    this.switcher.setLanguage(TAIGA[language])
  }

  t(key: i18nKey, params: Params = {}): string {
    return (this.dictionary()?.[ENGLISH[key]] ?? key).replace(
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
  provideAppInitializer(() => inject(I18n).ready),
  tuiLanguageSwitcher(async language => {
    switch (language) {
      case TAIGA.es:
        return import('@taiga-ui/i18n/languages/spanish')
      case TAIGA.de:
        return import('@taiga-ui/i18n/languages/german')
      case TAIGA.pl:
        return import('@taiga-ui/i18n/languages/polish')
      case TAIGA.fr:
        return import('@taiga-ui/i18n/languages/french')
      default:
        return import('@taiga-ui/i18n/languages/english')
    }
  }),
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

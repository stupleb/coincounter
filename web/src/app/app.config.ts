import {
  HttpErrorResponse,
  type HttpInterceptorFn,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http'
import {
  type ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core'
import { provideRouter, withComponentInputBinding } from '@angular/router'
import {
  provideTaiga,
  tuiButtonOptionsProvider,
  tuiDateFormatProvider,
} from '@taiga-ui/core'
import { tuiSwitchOptionsProvider } from '@taiga-ui/kit'
import { catchError, throwError } from 'rxjs'
import { routes } from './app.routes'
import { I18N_PROVIDERS } from './i18n/i18n'
import { Session } from './services/session'

// A request refused for want of a session sends the browser back to sign in.
const expiry: HttpInterceptorFn = (request, next) => {
  const session = inject(Session)

  return next(request).pipe(
    catchError((error: unknown) => {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        !request.url.endsWith('/login')
      ) {
        void session.expired()
      }

      return throwError(() => error)
    }),
  )
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withInterceptors([expiry])),
    provideTaiga({ mode: 'dark' }),
    tuiButtonOptionsProvider({ size: 'm' }),
    tuiDateFormatProvider({ mode: 'yyyy/mm/dd', separator: '-' }),
    tuiSwitchOptionsProvider({ showIcons: false }),
    I18N_PROVIDERS,
    provideAppInitializer(() => inject(Session).load()),
  ],
}

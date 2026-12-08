import { inject, Injectable } from '@angular/core'
import { TuiNotificationService } from '@taiga-ui/core'
import { I18n } from '../i18n/i18n'
import { escape } from '../utils/html'

@Injectable({ providedIn: 'root' })
export class Actions {
  private readonly notifications = inject(TuiNotificationService)
  private readonly i18n = inject(I18n)

  // Runs a request, showing a toast when it fails.
  async run(task: () => Promise<unknown>): Promise<boolean> {
    try {
      await task()

      return true
    } catch (error) {
      this.notifications
        .open(escape(this.i18n.explain(error)), { appearance: 'negative' })
        .subscribe()

      return false
    }
  }
}

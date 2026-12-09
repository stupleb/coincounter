import { inject, Pipe, type PipeTransform } from '@angular/core'
import { describe } from '../../../../shared/activity'
import type { Activity } from '../../../../shared/api'
import { I18n } from '../i18n/i18n'
import { AmountPipe } from './amount'

// What happened, in a sentence, with amounts as the app shows them.
@Pipe({ name: 'activity', pure: false })
export class ActivityPipe implements PipeTransform {
  private readonly i18n = inject(I18n)
  private readonly amount = new AmountPipe()

  transform(activity: Activity): string {
    return describe(
      activity,
      (key, params) => this.i18n.t(key, params),
      (sats, signed) => this.amount.transform(sats, signed),
      problem => this.i18n.say(problem),
    )
  }
}

import { Component } from '@angular/core'
import { RouterOutlet } from '@angular/router'
import { TuiRoot } from '@taiga-ui/core'

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, TuiRoot],
  template: '<tui-root><router-outlet /></tui-root>',
  styles: `
    :host {
      display: block;
      block-size: 100%;
    }

    tui-root {
      block-size: 100%;
    }
  `,
})
export class App {}

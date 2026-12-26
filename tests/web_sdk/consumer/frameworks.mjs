import * as sdk from '@terra/sdk'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import {createElement} from 'react'
import {createApp, h} from 'vue'
import {run} from './browser.mjs'

run(sdk, {
  react(container) {
    const root = createRoot(container)
    flushSync(() => root.render(createElement('canvas')))
    return () => root.unmount()
  },
  vue(container) {
    const app = createApp({render:() => h('canvas')})
    app.mount(container)
    return () => app.unmount()
  }
})

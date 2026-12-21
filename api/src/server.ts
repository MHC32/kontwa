import { createApp } from './app.js'
import { config } from './config.js'
import { startPush } from './push.js'

startPush()
createApp().listen(config.port, () => {
  console.log(`Kontwa API listening on port ${config.port}`)
})

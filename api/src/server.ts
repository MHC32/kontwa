import { createApp } from './app.js'
import { config } from './config.js'

createApp().listen(config.port, () => {
  console.log(`Kontwa API listening on port ${config.port}`)
})

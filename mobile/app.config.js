const { existsSync } = require('node:fs')
const { join } = require('node:path')

const FIREBASE = './google-services.json'

/** Each developer brings their own Firebase file, kept out of git. Without it the app still builds: only push notifications are missing. */
module.exports = ({ config }) => ({
  ...config,
  android: { ...config.android, ...(existsSync(join(__dirname, FIREBASE)) && { googleServicesFile: FIREBASE }) },
})

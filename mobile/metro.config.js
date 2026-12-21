// Metro bundles only this folder by default: it also needs /shared, the basket and money rules both tills use.
const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
config.watchFolders = [path.resolve(__dirname, '../shared')]
module.exports = config

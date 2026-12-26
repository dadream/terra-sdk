'use strict'

// Loaded only in the loopback-only workstation profile. The deployment
// image omits this module and the private application file.
const {createXyzImagerySource} = require('../sdk/js/imagery/terra_imagery_adapter')
const localApp = '/mnt/1t/projects/powermap/powermap-webmap/app.js'

module.exports = function powerMap(env, read, {bingUrl, publicXyz, invalid}) {
  const bing = 'bing-aerial'
  const source = read(localApp, 'utf8')
  const pattern = env.TERRA_BING_LABELS === '1' ? /^\s*aerialLabels:\s*'([^'\r\n]+)'/m :
    /^\s*aerialPlain:\s*'([^'\r\n]+)'/m
  const value = pattern.exec(source)?.[1]
  if (!value?.includes('{quadkey}')) invalid()
  const options = publicXyz(bing, 1, Number(env.TERRA_BING_MAX_LEVEL || 19), 256,
    env.TERRA_BING_ATTRIBUTION || '© Microsoft Bing')
  const template = value.replace(/^http:\/\//, 'https://')
  const origins = [0, 1, 2, 3].map(index => {
    const url = template.replace(/\{(?:0-3|s)\}/g, String(index))
      .replace(/\{subdomain\}/g, 't' + index)
    const source = createXyzImagerySource({...options, url})
    bingUrl(source.resolveTile({level: 0, matrix: 1, column: 0, row: 0}))
    return source
  })
  return {description: {kind: 'local-template', options}, resolve(z, x, y) {
    const selected = origins[(x & 1) + ((y & 1) << 1)]
    return bingUrl(selected.resolveTile({level: z - 1, matrix: z, column: x, row: y}))
  }}
}

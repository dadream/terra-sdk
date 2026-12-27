const fs = require('fs')
const path = require('path')
const {createHash} = require('crypto')
const {execFileSync} = require('child_process')
const {Script} = require('vm')

const output = process.argv[2] && path.resolve(process.argv[2])
if (!output) throw new Error('Missing product site output directory')

const required = [
  'index.html',
  'styles.css',
  'site.js',
  'assets/terra_browser_bundle.js',
  'assets/terra_worker.js',
  'assets/terra_sdk.wasm',
  'assets/release.json',
  'demo/globe/index.html',
  'demo/planar/index.html',
  'demo/styles.css',
  'demo/app.js',
  'demo/imagery_stream.js',
  'demo/viewer_status.js',
  'demo/navigation_scenarios.js',
  'demo/oblique-reverse.json',
  'services/index.html',
  'docs/quickstart/index.html',
  'license/index.html',
  'downloads/index.html'
]

for (const relativePath of required) {
  const file = path.join(output, relativePath)
  if (!fs.existsSync(file) || fs.statSync(file).size === 0) {
    throw new Error(`Missing product site artifact: ${relativePath}`)
  }
  const content = /\.(?:html|js|css|json)$/.test(relativePath)
    ? fs.readFileSync(file, 'utf8') : ''
  if (content.includes('__TERRA_')) {
    throw new Error(`Unresolved template marker in ${relativePath}`)
  }
}

const release = JSON.parse(fs.readFileSync(
  path.join(output, 'assets/release.json'), 'utf8'))
if (release.schema !== 'terra.product-site-release.v1' ||
    !/^\d+\.\d+\.\d+$/.test(release.version) ||
    release.tag !== `v${release.version}`) {
  throw new Error('Product site release metadata is invalid')
}
// Check bytes in the archive users actually download against the served
// demo, including the Worker and Wasm ABI pairing.
const hash = data => createHash('sha256').update(data).digest('hex')
const webPath = '/downloads/terra-sdk-' + release.version + '-web.tar.gz'
const archive = path.join(output, webPath)
if (release.web !== webPath || hash(fs.readFileSync(archive)) !== release.webSha256)
  throw Error('Web archive checksum mismatch')
const unpack = (name, maxBuffer) => execFileSync('tar', ['-xOzf', archive, name], {maxBuffer})
const web = JSON.parse(unpack('manifest.json', 2 * 1024 * 1024))
const webFiles = require('./lightweight_web_files.json')
if (JSON.stringify(Object.keys(web.files).sort()) !== JSON.stringify([...webFiles].sort()) ||
    web.files.LICENSE !== hash(fs.readFileSync(path.join(__dirname, '../sdk/LICENSE'))) ||
    hash(unpack('LICENSE', 8192)) !== web.files.LICENSE)
  throw Error('Incorrect Web inventory or license')
const downloads = fs.readFileSync(path.join(output, 'downloads/index.html'), 'utf8')
for (const kind of ['npm', 'source', 'mini', 'native', 'miniprogram']) {
  const visible = downloads.includes('data-release-asset="' + kind + '"')
  if (visible !== !!release[kind]) throw Error('Incorrect release links for ' + kind)
  if (visible && (!downloads.includes('href="' + path.basename(release[kind]) + '"') ||
      hash(fs.readFileSync(path.join(output, release[kind]))) !== release[kind + 'Sha256']))
    throw Error('Download archive mismatch for ' + kind)
}
if (web.schema !== 'terra.web-release.v1' || web.version !== release.version ||
    web.abi !== release.runtime.abi || web.protocol !== release.runtime.workerProtocol ||
    web.files['terra_sdk.wasm'] !== release.runtime.wasmSha256)
  throw Error('Web archive and demo runtime metadata differ')
for (const file of ['terra_browser_bundle.js', 'terra_worker.js', 'terra_sdk.wasm']) {
  const bytes = fs.readFileSync(path.join(output, 'assets', file))
  if (bytes.includes('x-terra-imagery-stream') || bytes.includes('application/vnd.terra.tiles-v'))
    throw Error('Workstation imagery protocol leaked into ' + file)
  const actual = hash(bytes)
  // A matching archive entry must fit in exactly the bytes served by the demo.
  if (actual !== web.files[file] || actual !== hash(unpack(file, bytes.length)))
    throw Error('Web archive and demo differ for ' + file)
  if (file === 'terra_sdk.wasm') {
    const exports = WebAssembly.Module.exports(new WebAssembly.Module(bytes))
    if (!exports.some(row => row.kind === 'function' && row.name === 'terra_abi_version'))
      throw Error('Terra Wasm artifact is missing its ABI entry point')
  } else {
    new Script(bytes.toString('utf8'), {filename: file})
  }
}
const home = fs.readFileSync(path.join(output, 'index.html'), 'utf8')
for (const href of ['/demo/globe/', '/demo/planar/', '/docs/quickstart/',
  '/services/', '/license/']) {
  if (!home.includes(`href="${href}"`)) {
    throw new Error(`Home page is missing ${href}`)
  }
}
const localizedPages = [
  'index.html',
  'demo/globe/index.html',
  'demo/planar/index.html',
  'services/index.html',
  'docs/quickstart/index.html',
  'license/index.html',
  'downloads/index.html'
]
const siteScript = fs.readFileSync(path.join(output, 'site.js'), 'utf8')
const catalogKeys = new Set(Array.from(
  siteScript.matchAll(/^    '([^']+)': \[/gm), (match) => match[1]))
if (!siteScript.includes("const storageKey = 'terra.siteLanguage'") ||
    !siteScript.includes("value === 'en' ? 'en' : 'zh-CN'")) {
  throw new Error('Product site language state does not default to Chinese')
}
const localizedRevisions = []
for (const relativePath of localizedPages) {
  const html = fs.readFileSync(path.join(output, relativePath), 'utf8')
  if (!html.includes('<html lang="zh-CN"') ||
      !html.includes('src="/site.js')) {
    throw new Error(`${relativePath} is missing Chinese-first localization`)
  }
  const referencedKeys = Array.from(html.matchAll(
    /data-i18n(?:-(?:title|aria-label|content))?="([^"]+)"/g),
  (match) => match[1])
  for (const key of referencedKeys) {
    if (!catalogKeys.has(key)) {
      throw new Error(`${relativePath} references unknown i18n key ${key}`)
    }
  }
  const siteMatch = /src="\/site\.js\?rev=([0-9a-f]{12})"/.exec(html)
  const styleMatch = /href="\/(?:demo\/)?styles\.css\?rev=([0-9a-f]{12})"/.exec(html)
  if (!siteMatch || !styleMatch || siteMatch[1] !== styleMatch[1]) {
    throw new Error(`${relativePath} is missing versioned site assets`)
  }
  localizedRevisions.push(siteMatch[1])
}
if (new Set(localizedRevisions).size !== 1) {
  throw new Error('Localized pages use different site asset revisions')
}
const services = fs.readFileSync(
  path.join(output, 'services/index.html'), 'utf8')
for (const id of ['tianditu-img-c', 'tianditu-img-w']) {
  if (!services.includes('href="/demo/globe/?imagery=' + id + '"'))
    throw new Error('Missing Tianditu demo entry point for ' + id)
}
const bundle = fs.readFileSync(
  path.join(output, 'assets/terra_browser_bundle.js'), 'utf8')
if (!bundle.includes('global.TerraWebSdk')) {
  throw new Error('Terra browser bundle is incomplete')
}
const demo = fs.readFileSync(path.join(output, 'demo/app.js'), 'utf8')
if (!bundle.includes('configureImageTransport') ||
    !demo.includes('options.configureImageTransport = window.TerraWorkstationImagery') ||
    hash(fs.readFileSync(path.join(output, 'demo/imagery_stream.js'))) !==
    hash(fs.readFileSync(path.join(__dirname, '../adapters/browser/imagery_stream.js')))) {
  throw new Error('Product demo imagery transport adapter is missing or out of date')
}
if (!demo.includes('fetch(rewriteLoopbackUrl(url), options)') ||
    !demo.includes("workerUrl: '/assets/terra_worker.js'")) {
  throw new Error('Product demo is missing its Worker or texture fetch URL adapter')
}
if (!demo.includes('Object.getOwnPropertyDescriptor') ||
    !demo.includes('descriptor.set.call(image, rewriteLoopbackUrl(value))')) {
  throw new Error('Product demo is missing its public HTTP image URL adapter')
}
if (demo.includes('makeSameOrigin')) {
  throw new Error('Product demo rewrites imagery URLs before SDK validation')
}
if (!demo.includes("url.searchParams.set('imagery', name)") ||
    !demo.includes("window.history.replaceState(null, '', url)")) {
  throw new Error('Product demo does not preserve the selected imagery profile')
}
if (!demo.includes("const resetLabel = text(isGlobe ? 'demo.globe' : 'demo.reset')")) {
  throw new Error('Product demo does not localize its dynamic reset control')
}
const revisions = []
for (const mode of ['globe', 'planar']) {
  const html = fs.readFileSync(
    path.join(output, 'demo', mode, 'index.html'), 'utf8')
  if (!html.includes("worker-src 'self'") || !html.includes("'wasm-unsafe-eval'")) {
    throw new Error(`${mode} demo policy does not permit its same-origin Wasm Worker`)
  }
  const bundleMatch =
    /src="\/assets\/terra_browser_bundle\.js\?rev=([0-9a-f]{12})"/.exec(html)
  const statusMatch =
    /src="\/demo\/viewer_status\.js\?rev=([0-9a-f]{12})"/.exec(html)
  const imageryMatch =
    /src="\/demo\/imagery_stream\.js\?rev=([0-9a-f]{12})"/.exec(html)
  const appMatch =
    /src="\/demo\/app\.js\?rev=([0-9a-f]{12})"/.exec(html)
  const scenarioMatch =
    /src="\/demo\/navigation_scenarios\.js\?rev=([0-9a-f]{12})"/.exec(html)
  const siteMatch =
    /src="\/site\.js\?rev=([0-9a-f]{12})"/.exec(html)
  const styleMatch =
    /href="\/demo\/styles\.css\?rev=([0-9a-f]{12})"/.exec(html)
  if (!bundleMatch || !statusMatch || !imageryMatch || !appMatch || !scenarioMatch || !siteMatch || !styleMatch) {
    throw new Error(`${mode} demo is missing versioned runtime assets`)
  }
  if (imageryMatch.index > appMatch.index) throw Error('Imagery adapter must load before the demo')
  if (bundleMatch[1] !== statusMatch[1] ||
      bundleMatch[1] !== imageryMatch[1] ||
      bundleMatch[1] !== appMatch[1] ||
      bundleMatch[1] !== scenarioMatch[1] ||
      bundleMatch[1] !== siteMatch[1] ||
      bundleMatch[1] !== styleMatch[1]) {
    throw new Error(`${mode} demo runtime asset revisions do not match`)
  }
  revisions.push(bundleMatch[1])
}
if (new Set(revisions).size !== 1) {
  throw new Error('Globe and planar demos use different runtime revisions')
}

console.log(`Terra SDK product site verified for ${release.tag}.`)

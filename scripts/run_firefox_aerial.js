#!/usr/bin/env node
'use strict'

// Firefox WebDriver BiDi transport for the same bounded route and cleanup
// assertions used by Chromium. The caller owns a disposable profile.
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const {spawn} = require('node:child_process')
const {once} = require('node:events')
const {setTimeout: wait} = require('node:timers/promises')
const drive = require('../tests/web_sdk/workstation_aerial_driver')

async function availablePort() {
  const server = net.createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const {port} = server.address()
  await new Promise(resolve => server.close(resolve))
  return port
}

function configure(profile) {
  // Disable ambient traffic. Only loopback is exempt from the dead proxy.
  const preferences = {
    'network.proxy.type': 1, 'network.proxy.http': '127.0.0.1', 'network.proxy.http_port': 9,
    'network.proxy.ssl': '127.0.0.1', 'network.proxy.ssl_port': 9, 'network.proxy.no_proxies_on': '127.0.0.1,localhost',
    'network.trr.mode': 5, 'network.dns.disablePrefetch': true, 'network.prefetch-next': false,
    'network.captive-portal-service.enabled': false, 'network.connectivity-service.enabled': false,
    'browser.shell.checkDefaultBrowser': false, 'browser.startup.page': 0,
    'browser.startup.homepage_override.mstone': 'ignore', 'browser.aboutwelcome.enabled': false,
    'datareporting.policy.dataSubmissionEnabled': false, 'app.update.auto': false
  }
  fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(preferences)
    .map(([key, value]) => 'user_pref(' + JSON.stringify(key) + ', ' + JSON.stringify(value) + ');\n').join(''),
  {flag: 'wx'})
}

async function connect(port, child) {
  const until = Date.now() + 15000
  while (Date.now() < until && child.exitCode === null && !child.signalCode) {
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/session')
    try {
      await once(ws, 'open', {signal: AbortSignal.timeout(1500)})
      return ws
    } catch { ws.close() }
    await wait(150)
  }
  throw Error('startup')
}

function connection(ws) {
  let id = 0
  const requests = new Map()
  ws.addEventListener('message', event => {
    const reply = JSON.parse(event.data)
    const item = requests.get(reply.id)
    if (item) item.finish(reply)
  })
  ws.addEventListener('close', () => {
    for (const item of requests.values()) item.finish(null)
  })
  return (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id
    const finish = response => {
      clearTimeout(timer)
      requests.delete(n)
      if (response?.type === 'success') resolve(response.result)
      else reject(Error(method))
    }
    const timer = setTimeout(() => finish(null), 10000)
    requests.set(n, {finish})
    ws.send(JSON.stringify({id: n, method, params}))
  })
}

async function main() {
  const [binary, profile, seconds] = process.argv.slice(2)
  const file = process.env.TERRA_AERIAL_REPORT
  if (!binary || !file || !profile || !(Number(seconds) > 0 && Number(seconds) <= 400)) throw Error('arguments')
  configure(profile)
  const port = await availablePort()
  const child = spawn(binary, ['--no-remote', '--new-instance', '--profile', profile,
    '--remote-debugging-port', String(port), 'about:blank'], {detached: true, stdio: 'ignore'})
  const exited = once(child, 'close').catch(() => {})
  function stop() {
    if (child.pid) try { process.kill(-child.pid, 'SIGTERM') } catch {}
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  const deadline = Date.now() + Number(seconds) * 1000
  const timeout = setTimeout(stop, Number(seconds) * 1000)
  let ws, send, session, failure, version
  try {
    ws = await connect(port, child)
    send = connection(ws)
    session = await send('session.new', {capabilities: {}})
    version = session.capabilities.browserVersion
    const {contexts} = await send('browsingContext.getTree', {maxDepth: 0})
    const context = contexts[0].context
    await send('browsingContext.setViewport', {context, viewport: {width: 720, height: 560}, devicePixelRatio: 1})
    async function navigate(url, source) {
      const {script} = await send('script.addPreloadScript', {functionDeclaration: '() => {' + source + '}'})
      await send('browsingContext.navigate', {context, url, wait: 'interactive'})
      await send('script.removePreloadScript', {script})
    }
    async function evaluate(expression) {
      const reply = await send('script.evaluate', {target: {context}, awaitPromise: true,
        expression: '(async () => JSON.stringify(await (' + expression + ')))()'})
      if (reply.type !== 'success') throw Error('evaluation')
      return reply.result.value === undefined ? undefined : JSON.parse(reply.result.value)
    }
    await drive({navigate, evaluate, deadline, browserPid: child.pid})
  } catch (err) {
    failure = /^(startup|evaluation|(?:session|browsingContext|script)\.\w+)$/.test(err.message) ? err.message : 'driver'
  } finally {
    if (session) {
      try { await send('session.end') } catch { failure = failure || 'session.end' }
    }
    ws?.close()
    clearTimeout(timeout)
    stop()
    const kill = setTimeout(() => {
      if (child.pid) try { process.kill(-child.pid, 'SIGKILL') } catch {}
    }, 6000)
    await exited
    clearTimeout(kill)
    const report = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : {browserPid: child.pid, steps: []}
    if (version) report.firefox = version
    if (failure) report.failure = failure
    report.passed = Boolean(report.passed && !failure)
    fs.writeFileSync(file, JSON.stringify(report))
    if (!report.passed) process.exitCode = 1
  }
}
main().catch(() => { process.exitCode = 1 })

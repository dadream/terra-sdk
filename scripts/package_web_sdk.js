'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const {execFileSync} = require('child_process')
const {verifyRelease} = require('./stage_lightweight_sdk')
const {stageSources} = require('./lightweight_sources')
const webFiles = require('./lightweight_web_files.json')

function digest(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function archive(name, source, members, output) {
  const destination = path.join(output, name)
  const pack = file => execFileSync('tar', ['--sort=name', '--format=gnu', '--mtime=@0', '--owner=0', '--group=0',
    '--numeric-owner', '--mode=644', '-czf', file, '-C', source, '--', ...members])
  pack(destination)
  const sha256 = digest(destination)
  if (require.main === module) {
    const tmp = fs.mkdtempSync(path.join(output, '.tar-'))
    try {
      const copy = path.join(tmp,name)
      pack(copy)
      if (digest(copy) !== sha256) throw Error('Archive is not reproducible: ' + name)
    } finally {
      fs.rmSync(tmp, {recursive:true, force:true})
    }
  }
  return {name, sha256}
}

function archiveWeb(candidate, output, version) {
  const web = path.join(candidate, 'web')
  const manifest = JSON.parse(fs.readFileSync(path.join(web, 'manifest.json')))
  if (manifest.version !== version) throw Error('Web and product release versions differ')
  return archive(`terra-sdk-${version}-web.tar.gz`, web, ['manifest.json', ...webFiles], output)
}

function archiveNpm(candidate, output, version) {
  const web = path.join(candidate, 'web')
  const name = `terra-sdk-${version}-npm.tgz`
  const tmp = fs.mkdtempSync(path.join(output, '.npm-pack-'))
  try {
    function pack() {
      const [result] = JSON.parse(execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--json',
        '--cache', path.join(tmp, 'cache'), '--pack-destination', tmp], {cwd:web, encoding:'utf8', timeout:60000}))
      if (result.name !== '@terra/sdk' || result.version !== version ||
          result.files.length !== webFiles.length + 1 ||
          !['manifest.json', ...webFiles].every(name => result.files.some(f => f.path === name)))
        throw Error('Unexpected file list in npm package')
      return path.join(tmp, result.filename)
    }
    const sha256 = digest(pack())
    const second = pack()
    if (digest(second) !== sha256) throw Error('npm pack is not reproducible')
    fs.renameSync(second, path.join(output, name))
    return {name, sha256}
  } finally {
    fs.rmSync(tmp, {recursive:true, force:true})
  }
}

if (require.main === module) {
  const [candidate, destination, ...flags] = process.argv.slice(2)
  const lightweight = !flags.includes('--reference')
  const withMini = flags.includes('--with-mini')
  if (!candidate || !destination || (!lightweight && flags.length !== 1) ||
      flags.some(flag => !['--lightweight', '--with-mini', '--reference'].includes(flag)))
    throw Error('Expected <candidate> <output> [--lightweight [--with-mini] | --reference]')
  const release = fs.realpathSync(candidate)
  const output = path.resolve(destination)
  const manifestFile = path.join(output, 'release_manifest.json')
  const sdk = verifyRelease(release)
  const {version} = JSON.parse(fs.readFileSync(path.join(release, 'web/manifest.json')))
  const manifest = lightweight ? {schema:'terra.sdk-release.v1', sdk_version:version}
    : JSON.parse(fs.readFileSync(manifestFile))
  if (manifest.sdk_version !== version) throw Error('Web and product release versions differ')
  if (lightweight) fs.mkdirSync(output)
  const artifacts = {web:archiveWeb(release, output, version), npm:archiveNpm(release, output, version)}
  if (lightweight) {
    const tmp = fs.mkdtempSync(path.join(output, '.sources-'))
    try {
      artifacts.source = archive('terra-sdk-' + version + '-source.tar.gz', tmp,
        stageSources(tmp, version, {withMini, withNative:false}), output)
    } finally {
      fs.rmSync(tmp, {recursive:true, force:true})
    }
    if (withMini) {
      const files = Object.keys(sdk.files).filter(n => n.startsWith('miniprogram/'))
        .map(n => n.slice('miniprogram/'.length)).sort()
      artifacts.mini = archive('terra-sdk-' + version + '-mini.tar.gz',
        path.join(release, 'miniprogram'), files, output)
    }
  }
  for (const [kind, item] of Object.entries(artifacts)) {
    manifest[kind + '_archive'] = item.name
    manifest[kind + '_sha256'] = item.sha256
  }
  Object.assign(manifest, {targets:lightweight ? Object.keys(artifacts) : ['web', 'npm', 'native', 'miniprogram'],
    web_release_id:sdk.id, web_abi:sdk.abi, web_worker_protocol:sdk.protocol})
  fs.writeFileSync(manifestFile, JSON.stringify(manifest,null,2)+'\n')
  fs.writeFileSync(path.join(output,'SHA256SUMS'), manifest.targets.map(kind =>
    manifest[kind + '_sha256'] + '  ' + manifest[kind + '_archive'] + '\n').join(''))
}

module.exports = {archiveWeb, archiveNpm}

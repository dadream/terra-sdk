'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const {execFileSync} = require('child_process')
const {verifyRelease} = require('./stage_lightweight_sdk')

function archiveWeb(candidate, output, version) {
  const web = path.join(candidate, 'web')
  const manifest = JSON.parse(fs.readFileSync(path.join(web, 'manifest.json')))
  if (manifest.version !== version) throw Error('Web and product release versions differ')
  const name = `terra-sdk-${version}-web.tar.gz`
  const destination = path.join(output, name)
  execFileSync('tar', ['--sort=name', '--format=gnu', '--mtime=@0', '--owner=0', '--group=0',
    '--numeric-owner', '--mode=644', '-czf', destination, '-C', web, 'manifest.json', ...Object.keys(manifest.files)])
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(destination)).digest('hex')
  return {name, sha256}
}

if (require.main === module) {
  const release = fs.realpathSync(process.argv[2])
  const output = path.resolve(process.argv[3])
  const manifestFile = path.join(output, 'release_manifest.json')
  const manifest = JSON.parse(fs.readFileSync(manifestFile))
  const sdk = verifyRelease(release)
  const web = archiveWeb(release, output, manifest.sdk_version)
  Object.assign(manifest, {web_archive:web.name, web_sha256:web.sha256,
    web_release_id:sdk.id, web_abi:sdk.abi, web_worker_protocol:sdk.protocol})
  fs.writeFileSync(manifestFile, JSON.stringify(manifest,null,2)+'\n')
  fs.appendFileSync(path.join(output,'SHA256SUMS'), web.sha256+'  '+web.name+'\n')
}

module.exports = {archiveWeb}

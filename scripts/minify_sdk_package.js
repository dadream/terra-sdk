const fs = require('fs')
const path = require('path')
const terser = require('terser')

async function minifyModule(source, name, {globalDefinitions = {}, compress = true} = {}) {
  const result = await terser.minify(source, {
    compress: compress ? {passes: 2, toplevel: true, unsafe: false, global_defs: globalDefinitions} : false,
    mangle: {toplevel: true},
    keep_fnames: false, keep_classnames: /^TerraViewer(?:Error)?$/, ecma: 2018,
    output: { comments: /^!|@preserve|@license|@cc_on/ }
  })
  if (result.error) throw result.error
  if (!result.code) throw new Error('Empty SDK module: ' + name)
  return result.code + '\n'
}

async function main() {
  const directory = process.argv[2]
  if (!directory) throw new Error('SDK utilities directory is required')
  function files(dir) {
    return fs.readdirSync(dir).sort().reduce((result, name) => {
      const file = path.join(dir, name)
      if (fs.statSync(file).isDirectory()) result.push(...files(file))
      else if (name.endsWith('.js')) result.push(file)
      return result
    }, [])
  }
  for (const file of files(directory)) {
    fs.writeFileSync(file, await minifyModule(fs.readFileSync(file, 'utf8'), file))

  }
}

module.exports = {minifyModule}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })

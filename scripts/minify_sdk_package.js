const fs = require('fs')
const path = require('path')
const terser = require('terser')

async function main() {
  const directory = process.argv[2]
  if (!directory) throw new Error('SDK utilities directory is required')
  for (const name of fs.readdirSync(directory).filter(name => name.endsWith('.js')).sort()) {
    const file = path.join(directory, name)
    // Rename lexical locals only. Public properties, exported names, function
    // names and evaluation order are preserved; no optimizing transforms.
    const result = await terser.minify(fs.readFileSync(file, 'utf8'), {
      compress: false, mangle: true, keep_fnames: true, keep_classnames: true, ecma: 2018,
      output: { comments: /^!|@preserve|@license|@cc_on/ }
    })
    if (result.error) throw result.error
    if (!result.code) throw new Error(`Empty SDK module: ${name}`)
    fs.writeFileSync(file, result.code + '\n')
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })

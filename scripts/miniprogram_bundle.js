'use strict'

const {minifyModule} = require('./minify_sdk_package')
const {moduleGraph, requirePattern} = require('./sdk_modules')
const acorn = require('acorn')

// Pool repeated property names without changing the actual property of any
// platform object, SDK option, message, or diagnostics record. Only named
// non-optional member access, explicit object keys and string values in
// expressions are rewritten. Directives and literal property keys keep their syntax.
function poolPropertyNames(source) {
  const tree = acorn.parse(source, {ecmaVersion: 2020}), names = new Set(), groups = new Map()
  function record(name, start, end, literal = false) {
    if (name.length < 5 || name === '__proto__') return
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name).push({start, end, literal})
  }
  function visit(node) {
    if (!node || typeof node.type !== 'string') return
    if (node.type === 'Identifier') names.add(node.name)
    if (node.type === 'MemberExpression' && !node.computed && !node.optional && node.property.type === 'Identifier' &&
        source[node.property.start-1] === '.')
      record(node.property.name, node.property.start-1, node.property.end)
    if (node.type === 'Property' && !node.computed && !node.shorthand && !node.method && node.kind === 'init' &&
        node.key.type === 'Identifier') record(node.key.name, node.key.start, node.key.end)
    let operands = []
    if (node.type === 'BinaryExpression') operands = [node.left,node.right]
    else if (node.type === 'CallExpression' || node.type === 'NewExpression') operands = node.arguments
    else if (node.type === 'ArrayExpression') operands = node.elements
    else if (node.type === 'ReturnStatement') operands = [node.argument]
    else if (node.type === 'ConditionalExpression') operands = [node.consequent,node.alternate]
    else if (node.type === 'Property' && node.kind === 'init') operands = [node.value]
    for (const operand of operands) if (operand && operand.type === 'Literal' && typeof operand.value === 'string')
      record(operand.value,operand.start,operand.end,true)
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit)
      else if (value && typeof value === 'object') visit(value)
    }
  }
  visit(tree)
  const declarations = [], edits = []
  const sorted = [...groups].sort((a,b) => b[1].length*(b[0].length-3) - a[1].length*(a[0].length-3))
  const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ$_'
  const suffix = letters + '0123456789'
  let counter = 0
  function identifier(value) {
    let name = letters[value % letters.length]
    value = Math.floor(value / letters.length)
    while (value) {
      --value; name += suffix[value % suffix.length]
      value = Math.floor(value / suffix.length)
    }
    return name
  }
  // A name absent from every lexical scope cannot shadow a binding. The
  // leading dollar also avoids generating a reserved keyword.

  for (const [name, rows] of sorted) {
    let symbol
    do { symbol = '$' + identifier(counter++) } while (names.has(symbol))
    const declaration = symbol + '=' + JSON.stringify(name)
    const references = rows.map(row=>{
      if (!row.literal) return {...row,replacement:'[' + symbol + ']'}
      // Terser can emit return"ready" or "name"in obj. An identifier needs
      // token boundaries that a quoted string supplies by itself.
      const word = /[\w$\u0080-\uffff]/
      const before = word.test(source[row.start-1] || '') ? ' ' : ''
      const after = word.test(source[row.end] || '') ? ' ' : ''
      return {...row,replacement:before + symbol + after}
    })
    const saving = references.reduce((n,row)=>n+row.end-row.start-row.replacement.length,0)
    if (saving <= declaration.length + 1) continue
    declarations.push(declaration)
    edits.push(...references)
  }
  edits.sort((a,b)=>a.start-b.start)
  let cursor=0
  const parts=[]
  for (const edit of edits) {
    if (edit.start < cursor) throw Error('Overlapping property references')
    parts.push(source.slice(cursor,edit.start),edit.replacement); cursor=edit.end
  }
  parts.push(source.slice(cursor))
  return declarations.length ? "'use strict';\nconst " + declarations.join(',') + ';\n' + parts.join('') : source
}

async function miniProgramBundle(root, entries) {
  const modules = [...moduleGraph(root,entries)].sort(([a],[b])=>a.localeCompare(b))
  const ids = new Map(modules.map(([path],i)=>[path,i]))
  const factories = modules.map(([,m])=>'function(require,module,exports){\n'+
    m.source.replace(requirePattern,(text,quote,name)=>'require('+ids.get(m.dependencies[name])+')')+'\n}')
  const loader = 'module.exports=(function(){const modules=['+factories.join(',\n')+'],cache=[];'+
    'return function load(i){if(!cache[i]){const m={exports:{}};cache[i]=m;modules[i](load,m,m.exports)}return cache[i].exports}})()'
  return {ids, code:poolPropertyNames(await minifyModule(loader,'Mini Program module graph'))}
}
module.exports = {miniProgramBundle}

'use strict'

const fs = require('fs')
const path = require('path')
const acorn = require('acorn')
const assert = require('assert')

const hostNames = new Set(['window', 'document', 'fetch', 'requestAnimationFrame', 'cancelAnimationFrame',
  'HTMLElement', 'Image', 'OffscreenCanvas', 'Worker', 'globalThis', 'self'])

function references(source) {
  const failures = []
  function visit(node, parent, field) {
    if (!node || !node.type) return
    if (node.type === 'Identifier' && hostNames.has(node.name)) {
      const property = field === 'property' && parent.type === 'MemberExpression' ||
        field === 'key' && (parent.type === 'Property' || parent.type === 'MethodDefinition')
      if (!property || parent.computed) failures.push(node.name + ' at line ' + node.loc.start.line)
    }
    for (const [key, child] of Object.entries(node)) {
      if (Array.isArray(child)) child.forEach(entry => visit(entry, node, key))
      else visit(child, node, key)
    }
  }
  visit(acorn.parse(source, {ecmaVersion: 2020, locations: true}))
  return failures
}

function check(directory) {
  for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
    const name = path.join(directory, entry.name)
    if (entry.isDirectory()) check(name)
    else if (name.endsWith('.js')) {
      const failures = references(fs.readFileSync(name, 'utf8'))
      assert.deepStrictEqual(failures, [], name + ': ' + failures.join(', '))
    }
  }
}

assert.strictEqual(references('transport.fetch(url); ({fetch(url) {return url}})').length, 0)
assert.strictEqual(references('typeof requestAnimationFrame; new Worker(url); ({fetch})').length, 3)
check('sdk/js')
check('adapters/wasm/lightweight')

const {moduleGraph} = require('../../scripts/sdk_modules')
const {browser, worker} = require('../../scripts/stage_lightweight_sdk')
const shipped = moduleGraph(process.cwd(), {...browser, ...worker})
for (const retired of ['adapters/webgl/world_display_plan.js', 'sdk/js/resources/resource_ledger.js',
  'adapters/webgl/terra_webgl_renderer.js', 'adapters/wasm/terra_globe_runtime.js']) {
  assert(!shipped.has(retired), 'Retired module in desktop Web package: ' + retired)
}

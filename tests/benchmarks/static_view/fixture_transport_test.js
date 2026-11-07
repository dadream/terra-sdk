'use strict'
const assert=require('assert'),vm=require('vm')
const {fixtureDocument}=require('./prepare')
const html=fixtureDocument(['sdk','experiment'],true)
const match=/<script>(.*?)<\/script>/s.exec(html)
assert(match&&html.indexOf(match[0])<html.indexOf('<script src="sdk.js">'),
  'Fixture transport was installed after SDK initialization')
assert(!fixtureDocument(['sdk'],false).includes('no-store'),'Live fixture changed its HTTP policy')
const calls=[],response=Promise.resolve({ok:true}),context={fetch(...args){calls.push(args);return response}}
vm.runInNewContext(match[1],context)
const input={url:'http://127.0.0.1/tile.png'},signal={},headers={},options={signal,headers,cache:'force-cache'}
assert.strictEqual(context.fetch(input,options),response)
assert.strictEqual(calls[0][0],input);assert.strictEqual(calls[0][1].signal,signal)
assert.strictEqual(calls[0][1].headers,headers);assert.strictEqual(calls[0][1].cache,'no-store')
assert.strictEqual(options.cache,'force-cache','Fixture transport mutated caller options')
context.fetch('case.json');assert.strictEqual(calls[1][1].cache,'no-store')
console.log('Offline fixture installs no-store before SDK load and preserves native fetch ownership and cancellation')

'use strict'
const {prepare}=require('../static_view/prepare')
const options=JSON.parse(process.argv[2])
const cases={'oblique-reverse':'testdata/benchmarks/beijing-oblique-reverse-v1.json',oblique:'testdata/benchmarks/beijing-oblique-flight-v1.json',
  zoom:'testdata/benchmarks/taian-rapid-zoom-v1.json'}
if(!cases[options.navigationCase||'oblique'])throw Error('Unknown fixed navigation case')
const scene={
  caseFile:cases[options.navigationCase||'oblique'],
  browserFile:'tests/benchmarks/navigation/browser.js',
  scripts:{scenarios:'tests/benchmarks/navigation/scenarios.js',acceptance:'tests/benchmarks/navigation/acceptance.js'}
}
if(options.captureNativeInputs)require('./prepare_capture')(options,scene)
else if(options.inputReplaySource)require('./prepare_replay')(options,scene)
else prepare(options,scene)

'use strict'

const fs = require('node:fs')
const path = require('node:path')
const drive = require('./driver')

module.exports = async (options, replay = drive) => {
  const {call, socket, evaluate} = options
  const out = process.env.TERRA_PERFORMANCE_OUTPUT
  const markers = {}
  const anchor = async name => {
    const key = 'terra-renderer-budget-' + name
    markers[key] = await evaluate('performance.mark(' + JSON.stringify(key) + ').startTime')
  }
  const gc = process.env.TERRA_TRACE_RENDERER_GC === '1'
  await call('Tracing.start', {categories:'-*,toplevel,blink.user_timing' + (gc ? ',v8,disabled-by-default-v8.gc' : ''),
    transferMode:'ReturnAsStream',streamCompression:'gzip'})
  try {
    await anchor('begin')
    try { await replay(options) } finally { await anchor('end') }
  } finally {
    let receive, timer
    const finished = new Promise((resolve,reject) => {
      receive = event => {
        const row = JSON.parse(String(event.data))
        if (row.method === 'Tracing.tracingComplete') resolve(row.params)
      }
      socket.addEventListener('message',receive)
      timer = setTimeout(()=>reject(Error('No Chromium trace completion')),15000)
    })
    // Consume both rejections even if the command fails before its notification.
    try {
      const [,result] = await Promise.all([call('Tracing.end'),finished])
      if (!result.stream) throw Error('Chromium trace stream is missing')
      let file
      try {
        file = fs.openSync(path.join(out,'renderer-tasks.json.gz'),'wx')
        for (;;) {
          const chunk=await call('IO.read',{handle:result.stream,size:262144})
          fs.writeFileSync(file,Buffer.from(chunk.data,chunk.base64Encoded?'base64':'utf8'))
          if(chunk.eof)break
        }
      } finally {
        try { if (file!==undefined) fs.closeSync(file) } finally {await call('IO.close',{handle:result.stream})}
      }
      if (result.dataLossOccurred) throw Error('Chromium dropped trace events')
      fs.writeFileSync(path.join(out,'renderer-clock.json'),JSON.stringify(markers))
    } finally {
      clearTimeout(timer)
      socket.removeEventListener('message',receive)
    }
  }
}

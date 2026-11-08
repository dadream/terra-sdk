;(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./input_replay'))
  else root.TerraInputCapture=factory(root.TerraInputReplay)
})(typeof self==='undefined'?this:self,function(replay){
  'use strict'
  const check=(value,message)=>{if(!value)throw Error(message)}
  function decode(bytes) {
    check(bytes instanceof Uint8Array&&bytes.byteLength>=56,'Truncated Native input capture')
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    check(view.getUint32(0,true)===0x54494331&&view.getUint32(4,true)===1,'Invalid Native input capture header')
    const counts=[0,1,2,3].map(i=>view.getUint32(8+i*4,true)),keys=counts[0]+counts[1]+counts[2]
    check(keys+counts[3]<=16384&&56+keys*16+counts[3]*32===bytes.byteLength,'Invalid Native input capture size')
    const wide=offset=>{const value=view.getUint32(offset,true)+view.getUint32(offset+4,true)*4294967296
      check(Number.isSafeInteger(value),'Native input capture counter exceeds safe integer');return value}
    const input={schema:'terra.lod-input.v1'},names=['availableRoots','availableDetails','unavailableDetails','heightRanges']
    let offset=56
    names.forEach((name,section)=>{
      input[name]=[]
      for(let i=0;i<counts[section];++i) {
        const row=[view.getUint32(offset,true),view.getInt32(offset+4,true),view.getInt32(offset+8,true),view.getInt32(offset+12,true)];offset+=16
        if(section===3){row.push(view.getFloat64(offset,true),view.getFloat64(offset+8,true));offset+=16}
        if(input[name].length) {
          const previous=input[name][input[name].length-1]
          let order=0
          for(let axis=0;axis<4&&!order;++axis)order=row[axis]-previous[axis]
          check(order>0,'Native input capture keys are not canonical and unique')
        }
        input[name].push(row)
      }
    })
    replay.encode(input) // Independently validates spatial keys and finite ranges.
    return {selectionCallId:wide(24),recordRevision:wide(32),heightRevision:wide(40),controllerGeneration:wide(48),bytes:bytes.byteLength,input}
  }
  function capture(abi) {
    const module=abi.module,bytes=module.call('test_input_capture',abi.context,0,0)
    check(bytes>=56&&bytes<=56+16384*32,'Native input capture unavailable or exceeds fixed bound')
    const pointer=module.alloc(bytes)
    try {
      check(module.call('test_input_capture',abi.context,pointer,bytes)===bytes,'Native input changed during synchronous capture')
      return decode(module.refreshMemory().bytes.slice(pointer,pointer+bytes))
    }finally{module.free(pointer)}
  }
  function installWorker(Type) {
    const handle=Type.prototype.handle
    Type.prototype.handle=function(message) {
      if(message.type==='test-input-capture')return captureAt(this.abi,message.heightKeys||[])
      return handle.call(this,message)
    }
  }
  function captureAt(abi,keys) {
    check(Array.isArray(keys)&&keys.length<=16,'Height-state probe key limit exceeded')
    const value=capture(abi)
    value.replayContexts=abi.module.call('test_replay_contexts')
    value.heightStates=keys.map(key=>{
      check(Array.isArray(key)&&key.length===4&&key.every((v,i)=>Number.isInteger(v)&&
        (i===0?v>=0&&v<=40:v>=-2147483648&&v<=2147483647)),'Invalid height-state probe key')
      const row=value.input.heightRanges.find(row=>key.every((v,i)=>v===row[i]))
      if(!row)return {key,presentInInput:false}
      const flags=abi.module.call('test_input_height_state',abi.context,...key,row[4],row[5])>>>0
      return {key,presentInInput:true,flags,present:Boolean(flags&1),rangeMatches:Boolean(flags&4),
        producerRevisionCurrent:Boolean(flags&8),detailReady:Boolean(flags&16),
        fragmentMask:(flags>>>8)&3,validMask:(flags>>>16)&3,refinedMask:(flags>>>24)&3}
    })
    return value
  }
  return {decode,capture,captureAt,installWorker}
});

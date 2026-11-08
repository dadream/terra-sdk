;(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./input_replay'))
  else root.TerraInputCapture=factory(root.TerraInputReplay)
})(typeof self==='undefined'?this:self,function(replay){
  'use strict'
  const check=(value,message)=>{if(!value)throw Error(message)}
  function decode(bytes) {
    check(bytes instanceof Uint8Array&&bytes.byteLength>=56,'Truncated Native input capture')
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    check(view.getUint32(0,true)===0x54494332&&view.getUint32(4,true)===2,'Invalid Native input capture header')
    const counts=[0,1,2,3].map(i=>view.getUint32(8+i*4,true)),keys=counts[0]+counts[1]+counts[2]
    check(keys+counts[3]<=16384&&56+keys*16+counts[3]*36===bytes.byteLength,'Invalid Native input capture size')
    const wide=offset=>{const value=view.getUint32(offset,true)+view.getUint32(offset+4,true)*4294967296
      check(Number.isSafeInteger(value),'Native input capture counter exceeds safe integer');return value}
    const input={schema:'terra.lod-input.v2'},names=['availableRoots','availableDetails','unavailableDetails','heightRanges']
    let offset=56
    names.forEach((name,section)=>{
      input[name]=[]
      for(let i=0;i<counts[section];++i) {
        const row=[view.getUint32(offset,true),view.getInt32(offset+4,true),view.getInt32(offset+8,true),view.getInt32(offset+12,true)];offset+=16
        if(section===3){row.push(view.getUint32(offset,true));offset+=4;row.push(view.getFloat64(offset,true),view.getFloat64(offset+8,true));offset+=16}
        if(input[name].length) {
          const previous=input[name][input[name].length-1]
          let order=0
          for(let axis=0;axis<(section===3?5:4)&&!order;++axis)order=row[axis]-previous[axis]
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
    check(bytes>=56&&bytes<=56+16384*36,'Native input capture unavailable or exceeds fixed bound')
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
  function decodeFragment(bytes) {
    check(bytes instanceof Uint8Array&&bytes.byteLength>=152,'Truncated height fragment capture')
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    check(view.getUint32(0,true)===0x54484631&&view.getUint32(4,true)===1,'Invalid height fragment capture header')
    const wide=offset=>{const value=view.getUint32(offset,true)+view.getUint32(offset+4,true)*4294967296
      check(Number.isSafeInteger(value),'Height fragment capture counter exceeds safe integer');return value}
    const count=view.getUint32(64,true),dimension=view.getUint32(60,true),fragment=view.getUint32(56,true)
    check(count>0&&count<=65536&&152+4*count===bytes.byteLength&&fragment<=1&&
      count===(dimension+1)*(dimension+2)/2,'Invalid height fragment capture size')
    const result={selectionCallId:wide(8),recordRevision:wide(16),heightRevision:wide(24),controllerGeneration:wide(32),
      key:[view.getUint32(40,true),view.getInt32(44,true),view.getInt32(48,true),view.getInt32(52,true)],
      fragment,dimension,sampleCount:count,dataLevel:view.getUint32(68,true),contentRevision:wide(72),
      dataSpacing:view.getFloat64(80,true),minimum:view.getFloat64(88,true),maximum:view.getFloat64(96,true),
      heightScale:view.getFloat64(104,true),producerHeightRevision:wide(112),
      sampleDigest:Array.from(bytes.subarray(120,152),value=>value.toString(16).padStart(2,'0')).join(''),
      samples:Array.from({length:count},(_,i)=>view.getInt32(152+4*i,true))}
    check(result.key[0]<=40&&result.dataLevel<=40&&result.dataLevel<=result.key[0]&&
      Number.isFinite(result.dataSpacing)&&result.dataSpacing>=0&&Number.isFinite(result.heightScale)&&result.heightScale>0&&
      Number.isFinite(result.minimum)&&Number.isFinite(result.maximum)&&result.minimum<=result.maximum,
      'Invalid height fragment capture provenance')
    let minimum=Infinity,maximum=-Infinity
    for(const value of result.samples){minimum=Math.min(minimum,value*result.heightScale);maximum=Math.max(maximum,value*result.heightScale)}
    check(minimum===result.minimum&&maximum===result.maximum,'Height fragment capture interval differs from samples')
    return result
  }
  function captureFragment(abi,key,fragment) {
    const module=abi.module,args=[abi.context,...key,fragment],bytes=module.call('test_input_height_fragment',...args,0,0)
    check(bytes>=152&&bytes<=152+65536*4,'Height fragment capture unavailable or exceeds fixed bound')
    const pointer=module.alloc(bytes)
    try {
      check(module.call('test_input_height_fragment',...args,pointer,bytes)===bytes,'Height fragment changed during synchronous capture')
      return decodeFragment(module.refreshMemory().bytes.slice(pointer,pointer+bytes))
    }finally{module.free(pointer)}
  }
  function captureAt(abi,keys) {
    check(Array.isArray(keys)&&keys.length<=16,'Height-state probe key limit exceeded')
    const value=capture(abi)
    value.replayContexts=abi.module.call('test_replay_contexts')
    value.heightStates=keys.map(key=>{
      check(Array.isArray(key)&&key.length===4&&key.every((v,i)=>Number.isInteger(v)&&
        (i===0?v>=0&&v<=40:v>=-2147483648&&v<=2147483647)),'Invalid height-state probe key')
      const rows=value.input.heightRanges.filter(row=>key.every((v,i)=>v===row[i]))
      if(!rows.length)return {key,presentInInput:false}
      const intervals=[[0,0],[0,0]];let mask=0
      for(const row of rows){mask|=1<<row[4];intervals[row[4]]=[row[5],row[6]]}
      const flags=abi.module.call('test_input_height_state',abi.context,...key,mask,...intervals[0],...intervals[1])>>>0
      const fragments=[]
      for(let f=0;f<2;++f)if(flags&(1<<(8+f))) {
        const captured=captureFragment(abi,key,f)
        for(const name of ['selectionCallId','recordRevision','heightRevision','controllerGeneration'])
          check(captured[name]===value[name],'Height fragment operation differs: '+name)
        check(captured.key.every((v,i)=>v===key[i])&&captured.fragment===f,'Height fragment spatial owner differs')
        check((captured.producerHeightRevision===value.heightRevision)===Boolean(flags&8),'Height fragment producer differs')
        fragments.push(captured)
      }
      return {key,presentInInput:true,flags,present:Boolean(flags&1),rangeMatches:Boolean(flags&4),
        producerRevisionCurrent:Boolean(flags&8),detailReady:Boolean(flags&16),
        fragmentMask:(flags>>>8)&3,validMask:(flags>>>16)&3,refinedMask:(flags>>>24)&3,fragments}
    })
    return value
  }
  return {decode,decodeFragment,captureFragment,capture,captureAt,installWorker}
});

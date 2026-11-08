(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory()
  else root.TerraInputReplay=factory()
})(typeof self==='undefined'?this:self,function(){
  'use strict'
  const require=(value,message)=>{if(!value)throw Error(message)}
  const compare=(a,b)=>{for(let i=0;i<(a.length===7?5:4);++i)if(a[i]!==b[i])return a[i]-b[i];return 0}
  function encode(input) {
    require(input&&input.schema==='terra.lod-input.v2','Replay requires a complete canonical source snapshot')
    const names=['availableRoots','availableDetails','unavailableDetails','heightRanges']
    const sections=names.map((name,section)=>{
      require(Array.isArray(input[name]),'Missing replay source section: '+name)
      const rows=input[name].map(row=>{
        require(Array.isArray(row)&&row.length===(section===3?7:4),'Invalid replay source row')
        require(row.slice(0,4).every((n,i)=>Number.isInteger(n)&&(i===0?n>=0&&n<=40:n>=-2147483648&&n<=2147483647)),
          'Invalid replay spatial key')
        if(section===3)require(Number.isInteger(row[4])&&row[4]>=0&&row[4]<=1&&Number.isFinite(row[5])&&Number.isFinite(row[6])&&row[5]<=row[6],'Invalid replay height interval')
        return row.slice()
      }).sort(compare)
      for(let i=1;i<rows.length;++i)require(compare(rows[i-1],rows[i])!==0,'Duplicate replay source key')
      return rows
    })
    require(sections.reduce((n,rows)=>n+rows.length,0)<=16384,'Replay source envelope exceeded')
    const bytes=24+sections.slice(0,3).reduce((n,rows)=>n+rows.length*16,0)+sections[3].length*36
    const buffer=new ArrayBuffer(bytes),view=new DataView(buffer)
    view.setUint32(0,0x54524932,true);view.setUint32(4,2,true)
    let offset=24
    sections.forEach((rows,section)=>{
      view.setUint32(8+section*4,rows.length,true)
      for(const row of rows) {
        view.setUint32(offset,row[0],true)
        for(let i=1;i<4;++i)view.setInt32(offset+i*4,row[i],true)
        offset+=16
        if(section===3){view.setUint32(offset,row[4],true);offset+=4;view.setFloat64(offset,row[5]===0?0:row[5],true);view.setFloat64(offset+8,row[6]===0?0:row[6],true);offset+=16}
      }
    })
    return new Uint8Array(buffer)
  }

  // Both host variants run the same production ABI. Only this private test
  // module supplies the additional symbols; no product export is patched.
  function installAbi(Type,input) {
    const wire=encode(input)
    require(!Type.prototype.testInstallReplayInput&&!Type.prototype.testReplayStatus,'Replay ABI already installed')
    Type.prototype.testInstallReplayInput=function() {
      const pointer=this.module.alloc(wire.byteLength)
      try {
        this.module.refreshMemory().bytes.set(wire,pointer)
        return this.module.call('test_replay_install',this.context,pointer,wire.byteLength)
      }finally{this.module.free(pointer)}
    }
    Type.prototype.testReplayStatus=function() {
      const pointer=this.module.alloc(32)
      try {
        require(this.module.call('test_replay_status',this.context,pointer,8)===0,'Private replay status failed')
        const view=this.module.refreshMemory().dataView,values=[]
        for(let i=0;i<8;++i)values.push(view.getUint32(pointer+i*4,true))
        return {...Object.fromEntries(['armed','entries','selections','checks','drift','nativeBytes'].map((name,i)=>[name,values[i]])),
          selectionFloor:values[6]+values[7]*4294967296}
      }finally{this.module.free(pointer)}
    }
    return ()=>{delete Type.prototype.testInstallReplayInput;delete Type.prototype.testReplayStatus}
  }

  function installRuntime(Type,onReceipt) {
    const initialize=Type.prototype.initialize,destroy=Type.prototype.destroy,leases=new WeakMap(),active=new Set()
    Type.prototype.initialize=async function() {
      require(!leases.has(this),'Replay runtime initialized twice')
      const lease=this.resourceLedger.reserve('test-terrain-input-replay',2*1024*1024)
      require(lease,'Private replay source requires funded scratch and retained metadata')
      const diagnostics=this.terrainInputDiagnostics,consume=diagnostics.consume
      diagnostics.consume=function(selection,revision){if(onReceipt)onReceipt(selection);return consume.call(this,selection,revision)}
      const state={lease,diagnostics,consume}
      leases.set(this,state);active.add(state)
      return initialize.call(this)
    }
    Type.prototype.destroy=function() {
      try{return destroy.call(this)}finally{
        const state=leases.get(this),release=()=>{
          if(state){state.lease.release();state.diagnostics.consume=state.consume;leases.delete(this);active.delete(state)}
        }
        if(this.abi&&this.abi.termination)this.abi.termination.then(release,release)
        else release()
      }
    }
    const restore=()=>{Type.prototype.initialize=initialize;Type.prototype.destroy=destroy}
    restore.drain=async()=>{
      const deadline=Date.now()+2000
      while(active.size&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,20))
      require(active.size===0,'Replay fixture still owns runtime credit or peer termination')
    }
    return restore
  }
  function installWorker(Type) {
    const handle=Type.prototype.handle
    Type.prototype.handle=function(message) {
      if(message.type==='test-replay-status')return this.abi.testReplayStatus()
      if(message.type==='test-replay-install')return {code:this.abi.testInstallReplayInput(),status:this.abi.testReplayStatus()}
      return handle.call(this,message)
    }
  }
  async function attach(sdk,report,test) {
    const response=await fetch('lod-input.json'),input=await response.json()
    require(response.ok,'Replay source snapshot is unavailable')
    const restoreAbi=installAbi(sdk.testAbi.TerraAbi,input)
    report.selectionOperations=[]
    report.scope='Fixed Native LOD metadata in a private Wasm build; real Web production/display with immutable captured source bytes. Instrumented diagnostic, not product timing acceptance.'
    let invalid=false,floor=null,ownerGeneration=null
    const restoreRuntime=installRuntime(sdk.runtime.TerraGlobeRuntime,selection=>{
      if(!selection||!selection.input)return
      const stage=floor===null?'discovery':selection.selectionCallId>floor?'fixed':'retained'
      if(floor!==null&&(selection.ownerGeneration!==ownerGeneration||stage==='fixed'&&
          selection.input.digest!==test.options.inputReplay.digest))invalid=true
      require(report.selectionOperations.length<6000,'Replay receipt envelope exceeded')
      report.selectionOperations.push({phase:report.phase,stage,selection:JSON.parse(JSON.stringify(selection))})
    })
    return {
      async prepare(viewer) {
        const runtime=viewer.runtime,abi=runtime.abi,deadline=performance.now()+5000
        for(;;) {
          const value=abi.isWorker?await abi.send({type:'test-replay-install'}):
            {code:abi.testInstallReplayInput(),status:abi.testReplayStatus()}
          if(value.code===0) {
            floor=value.status.selectionFloor
            ownerGeneration=runtime.terrainInputDiagnostics.consumed.ownerGeneration
            report.replayBoundary={selectionFloor:floor,ownerGeneration,status:value.status}
            runtime.scheduleRefresh()
            return
          }
          require(value.code===2,'Private replay source installation failed')
          require(performance.now()<deadline,'Replay could not obtain an idle Native boundary')
          await new Promise(resolve=>setTimeout(resolve,20))
        }
      },
      async finish(viewer) {
        const abi=viewer.runtime.abi,status=abi.isWorker?
          await abi.send({type:'test-replay-status'}):abi.testReplayStatus()
        require(status.armed===1&&status.drift===0&&status.selections>0&&status.checks===2*status.selections,
          'Replay boundary did not preserve actual selection metadata')
        require(status.nativeBytes>0&&status.nativeBytes<=2*1024*1024,'Replay source exceeded its credited workspace')
        const operations=report.selectionOperations.filter(row=>row.stage==='fixed').length
        require(!invalid&&operations>0,'Native consumed another source snapshot')
        report.inputReplay={...test.options.inputReplay,status,operations,
          creditedBytes:2*1024*1024,consumedInputFixed:true,productTimingEligible:false}
      },
      async close(){
        try{await restoreRuntime.drain();require(!invalid,'Replay observed a changed consumed input')}
        finally{restoreRuntime();restoreAbi()}
      }
    }
  }
  return {encode,installAbi,installRuntime,installWorker,attach}
})

const assert=require('assert')
const fs=require('fs')
const {verify}=require('./native_imagery_recovery_contract')

// Preserve the blocked dependency when this deliberate ordering fails. Keep
// the diagnostic bounded: counters/flags, never mesh, image or request payloads.
function barrierState(runtime) {
  const pick=(value,names)=>Object.fromEntries(names.map(name=>[name,value&&value[name]]))
  const r=runtime.renderer,clock=runtime.frameClock,memory=runtime.resourceLedger.stats()
  const ownerRows=Object.entries(memory.owners).filter(([,v])=>v.reserved+v.resident+v.retired>0)
    .sort((a,b)=>(b[1].reserved+b[1].resident+b[1].retired)-(a[1].reserved+a[1].resident+a[1].retired))
  const planning=runtime.abi.imageryPlanning||runtime.localExecution&&runtime.localExecution.imageryPlanning
  const reclaimable={entries:0,bytes:0}
  for(const [id,entry]of r.textures.cache.entries)if(!entry.holds&&r.textures.cache.canEvict(id,entry.value)) {
    ++reclaimable.entries;reclaimable.bytes+=entry.byteSize
  }
  return {worker:Boolean(runtime.abi.isWorker),
    meshes:{presented:runtime.meshFrames.presented&&runtime.meshFrames.presented.draws.length,
      candidate:runtime.meshFrames.candidate&&runtime.meshFrames.candidate.draws.length,
      current:r.current&&r.current.draws.length,display:r.displaySurface&&r.displaySurface.current.draws.length,
      modelRevision:r.current&&r.current.updateState&&r.current.updateState.modelRevision,
      identity:runtime.meshFrames.presented&&runtime.meshFrames.presented.meshIdentity,
      recovery:pick(runtime.meshRecovery,['changed','revision']),capacityBlocked:runtime.meshCapacityBlocked},
    quality:pick(r.stats().quality,['state','ready','sourceDrawCount','planningComplete','targetMet',
      'resolvedMaxPixelError','targetPixelError','cameraCurrent','terrainSelectionCurrent',
      'measurementPending','visibilityProofsPending','coverageSubmitted','missingCount',
      'limitedByCache','limitedByGeometryBudget','presentationResourcesPending']),
    world:pick(r.worldDisplay.snapshot(),['builds','completed','cancelled','refused','slices',
      'records','preparing','bytes','demandIndexBytes']),
    textures:Object.assign(pick(r.textures.stats(),['state','active','queued','desired','targetDesired','targetMissing',
      'presentationTiles','stagedTiles','frontierTiles','protected','blockedByCapacity','blockedByFailure']),
      {protectionRevision:r.textures.protectionRevision,presented:r.presentedTextures.size,
        retained:r.textures.retainedTargets.size,reclaimable}),
    resources:{requested:r.resourcesRequested,presentationPending:r.presentationResourcesPending,
      preparationDue:r.presentationPreparationDue,gpuPending:Boolean(r.pendingSubmission),
      gpuUploading:r.submissions.uploading,partitionActive:Boolean(r.partitionActive),
      partitionQueued:r.partitionQueue.length,partitionUploads:r.partitionUploads.length},
    frameClock:pick(clock.snapshot(),['pendingAnimations','pendingInputs','pendingWork','pendingRender']),
    imagery:{refreshing:runtime.imageryRefreshing,pending:runtime.imageryRefreshPending,
      candidateEvaluating:runtime.candidateEvaluating,continuation:Boolean(runtime.imageryContinuationTimer),
      capacity:pick(runtime.imageryCapacityWait,['availability','camera','source']),
      capacityIdentity:runtime.imageryCapacityWait&&runtime.imageryCapacityWait.meshIdentity,
      planning:pick(planning,['stage','viewRevision','modelRevision','ageMs']),
      diagnostics:runtime.diagnostics.filter(value=>/imagery|capacity/.test(value.kind)).slice(-3).map(value=>
        ({kind:value.kind,at:value.at,detail:pick(value.detail,['bytes','shortfallBytes','recovering','modelRevision'])}))},
    memory:Object.assign(pick(memory,['maximumBytes','bytes','reservedBytes','residentBytes','retiredBytes',
      'overBudgetBytes']),{availabilityRevision:runtime.resourceLedger.availabilityRevision,
        eligibilityRevision:runtime.resourceLedger.eligibilityRevision,
        owners:Object.fromEntries(ownerRows.slice(0,24)),omittedOwners:Math.max(0,ownerRows.length-24)})}
}

// Let a real partial handoff's displayed imagery finish before preparing the
// remaining group. A slow terrain worker can naturally produce this order.
// Capacity recovery must still advance: coverage admission does not prepay the
// intermediate cut's full precision. A recovery yield is not a completed order.
// Native group selection, memory and precision remain unchanged.
function orderHandoff(runtime) {
  const renderer=runtime.renderer,refresh=runtime.refresh
  const evidence={attempts:0,yieldForRecovery:0,recoveryBypasses:0}
  let gate,attempt,closed=false,failed
  const yieldRecovery=()=>{
    if(attempt&&attempt.outcome==='waiting') {
      attempt.outcome='recovery';++evidence.yieldForRecovery
    }
  }
  runtime.refresh=async function(...args) {
    if(!closed&&!this.destroyed&&this.meshRecovery) {
      ++evidence.recoveryBypasses
      // Remember recovery even when this call completes it before the waiting
      // attempt's next sample. That attempt must not resume a stale ordering.
      yieldRecovery()
      return refresh.apply(this,args)
    }
    if(!closed&&!evidence.completed&&!this.refreshing&&this.meshFrames.presented&&
        this.meshFrames.presented.draws.length===3) {
      if(!gate) {
        const current=attempt=evidence.lastAttempt={number:++evidence.attempts,
          meshes:this.meshFrames.presented.draws.map(draw=>draw.resourceId),outcome:'waiting',waitMs:0}
        const start=Date.now()
        gate=(async()=>{
          let stable=0
          while(!closed&&!this.destroyed&&Date.now()-start<3000) {
            if(this.meshRecovery)yieldRecovery()
            if(current.outcome==='recovery')return
            const q=renderer.stats().quality
            if(q.sourceDrawCount===3&&q.planningComplete&&q.targetMet&&
                !this.imageryRefreshing&&!this.imageryRefreshPending) {
              if(++stable===3) {
                evidence.completed=true;evidence.waitMs=Date.now()-start
                evidence.meshes=current.meshes
                evidence.measuredRows=q.measurementRegionCount
                evidence.bytes=this.resourceLedger.bytes
                current.outcome='completed'
                break
              }
            } else stable=0
            await new Promise(resolve=>setTimeout(resolve,5))
          }
          if(this.meshRecovery)yieldRecovery()
          if(current.outcome==='recovery')return
          if(!closed&&!this.destroyed&&!evidence.completed)assert.fail(
            'Intermediate imagery failed to finish at the order barrier: '+JSON.stringify(barrierState(this)))
        })().catch(error=>{
          current.outcome='failed';failed=error;closed=true;runtime.lastError=error.message
        }).finally(()=>{
          current.waitMs=Date.now()-start
          if(current.outcome==='waiting')current.outcome='closed'
          if(attempt===current) {
            attempt=null;gate=null
          }
        })
      }
      await gate
    }
    if(!closed&&!this.destroyed)return refresh.apply(this,args)
  }
  return {evidence,async close() {
    closed=true;runtime.refresh=refresh
    if(gate)await gate
    if(failed)throw failed
  }}
}
async function run(bytes,worker) {
  let control
  try {
    const result=await verify(bytes,worker,async({runtime,index})=>{
      if(index===3)control=orderHandoff(runtime)
      if(index===4) {
        assert(control&&control.evidence.completed,
          'Ordered handoff never exercised the intermediate display')
        const prepared=runtime.renderer.meshPreparationStats.last
        assert(prepared.emptyCoverageCells>0,'Native empty-cell proof did not reach display admission')
        control.evidence.finalPreparation={emptyCoverageCells:prepared.emptyCoverageCells,
          worldCutBytes:prepared.worldCutBytes,attempts:runtime.renderer.meshPreparationStats.attempts}
        await control.close()
      }
    })
    return {...result,order:control.evidence}
  } finally {if(control)await control.close()}
}
module.exports=async bytes=>{
  await require('../js/ordered_handoff_barrier_contract')(orderHandoff)
  const result=[]
  for(const worker of [false,true])result.push(await run(bytes,worker))
  console.log('Ordered Direct/Worker 2MiB handoff preserves fully measured mixed coverage and completes',JSON.stringify(result))
  return result
}
module.exports.orderHandoff=orderHandoff
if(require.main===module)module.exports(fs.readFileSync(process.argv[2])).catch(error=>{
  console.error(error);process.exitCode=1
})

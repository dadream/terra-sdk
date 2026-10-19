const {MeasurementSender,MeasurementReceiver}=require('./measurement_transport')

// The Direct client uses the same packed host evidence and byte ownership.
// Only the grant and receipt stay in this executor rather than crossing IPC.
class LocalMeasurementDelivery {
  constructor(ledger) {
    this.ledger=ledger;this.sender=new MeasurementSender()
    this.receiver=new MeasurementReceiver(ledger,items=>this.sender.forget(items))
  }
  async publish(value,retainedIds,turn,cancelled) {
    if(!value.measurements)return value
    let credit,pins,work
    try {
      work=this.sender.begin(value.measurements,retainedIds)
      pins=this.receiver.pin(work.quote().references)
      if(pins.missing.length) {
        work.cancel();this.sender.forget(pins.missing);pins.release()
        work=this.sender.begin(value.measurements,retainedIds);pins=this.receiver.pin(work.quote().references)
      }
      if(work.bytes) {
        credit=this.ledger.reserve('imagery-measurement-wire',work.bytes)
        if(!credit){await this.ledger.reclamation.pending;if(!cancelled())credit=this.ledger.reserve('imagery-measurement-wire',work.bytes)}
        if(!credit)throw Object.assign(new Error('Measurement mirror capacity is occupied'),
          {status:9,capacityRevision:this.ledger.availabilityRevision})
      }
      if(cancelled())return {superseded:true}
      work.grant(work.bytes)
      this.active={work,credit}
      while(!work.step(256).done) {
        await turn.wait()
        if(cancelled())return {superseded:true}
      }
      const packet=work.packet();work.commit()
      const measurements=this.receiver.receive(packet,credit);credit=null
      return Object.assign({},value,{measurements})
    }finally {
      if(work&&!work.finished)work.cancel()
      if(credit)credit.release()
      if(pins)pins.release()
      this.active=null
    }
  }
  close() {
    if(this.active){this.active.work.cancel();if(this.active.credit)this.active.credit.release()}
    this.sender.clear();this.receiver.clear()
  }
}

module.exports={LocalMeasurementDelivery}

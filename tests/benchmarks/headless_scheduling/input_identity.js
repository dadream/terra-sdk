'use strict'
// Independent evidence encoder: no SDK identity helpers or native bytes.
const assert=require('assert'),{createHash}=require('crypto')
const sha=parts=>{const hash=createHash('sha256');for(const part of parts)hash.update(part);return hash.digest('hex')}
const integer=(value,minimum,maximum)=>Number.isInteger(value)&&value>=minimum&&value<=maximum
const u32=value=>{assert(integer(value,0,0xffffffff),'Invalid uint32');const bytes=Buffer.alloc(4);bytes.writeUInt32LE(value);return bytes}
const compare=(a,b)=>{for(let i=0;i<a.length;++i)if(a[i]!==b[i])return a[i]-b[i];return 0}
function key(value) {
  assert(Array.isArray(value)&&value.length===4&&integer(value[0],0,0xffffffff)&&
    value.slice(1).every(v=>integer(v,-0x80000000,0x7fffffff)),'Invalid terrain key')
  return value.map(v=>v===0?0:v)
}
function keyBytes(value) {
  const bytes=Buffer.alloc(16);bytes.writeUInt32LE(value[0])
  for(let i=1;i<4;++i)bytes.writeInt32LE(value[i],i*4)
  return bytes
}
function uniqueKeys(values) {
  assert(Array.isArray(values),'Missing resource section')
  return [...new Map(values.map(value=>{const row=key(value);return [row.join('/'),row]})).values()].sort(compare)
}
function inputSummary(value) {
  assert(value&&value.schema==='terra.lod-input.v2','Missing canonical input snapshot schema')
  const sections=[uniqueKeys(value.availableRoots),uniqueKeys(value.availableDetails),uniqueKeys(value.unavailableDetails)]
  assert(Array.isArray(value.heightRanges),'Missing height ranges')
  const ranges=new Map()
  for(const row of value.heightRanges) {
    assert(Array.isArray(row)&&row.length===7&&integer(row[4],0,1),'Invalid height range')
    const coordinates=key(row.slice(0,4)).concat(row[4]),identity=coordinates.join('/'),low=row[5],high=row[6]
    assert(Number.isFinite(low)&&Number.isFinite(high)&&low<=high,'Invalid height bounds')
    const previous=ranges.get(identity)
    assert(!previous||previous[5]===low&&previous[6]===high,'Conflicting height ranges')
    ranges.set(identity,coordinates.concat(low===0?0:low,high===0?0:high))
  }
  sections.push([...ranges.values()].sort(compare))
  const parts=[Buffer.from('terra.lod-input.v2\0')]
  sections.forEach((rows,index)=>{
    parts.push(u32(index+1),u32(rows.length))
    for(const row of rows) {
      parts.push(keyBytes(row))
      if(index===3) {
        parts.push(u32(row[4]))
        const range=Buffer.alloc(16);range.writeDoubleLE(row[5]);range.writeDoubleLE(row[6],8);parts.push(range)
      }
    }
  })
  return {schema:'terra.lod-input.v2',digestAlgorithm:'sha256',digest:sha(parts),
    counts:Object.fromEntries(['roots','details','unavailable','heightRanges'].map((name,i)=>[name,sections[i].length]))}
}
function memberSummary(keys) {
  assert(Array.isArray(keys),'Missing terrain members')
  const members=new Map()
  for(const encoded of keys) {
    assert(typeof encoded==='string'&&/^-?\d+(?:\/-?\d+){4}$/.test(encoded),'Invalid spatial member')
    const row=encoded.split('/').map(Number),coordinates=key(row.slice(0,4))
    assert(integer(row[4],0,0xffffffff),'Invalid fragment')
    const member=coordinates.concat(row[4]);members.set(member.join('/'),member)
  }
  const rows=[...members.values()].sort(compare),parts=[Buffer.from('terra.terrain-members.v1\0'),u32(rows.length)]
  for(const row of rows)parts.push(keyBytes(row),u32(row[4]))
  return {digest:sha(parts),count:rows.length}
}
function validateNative(row) {
  const evidence=row.inputEvidence
  assert(evidence&&evidence.schema==='terra.native-terrain-input-evidence.v1','Missing native consumed input receipt')
  assert(Number.isSafeInteger(evidence.selectionCallId)&&evidence.selectionCallId>0&&
    Number.isSafeInteger(evidence.controllerGeneration)&&evidence.controllerGeneration>0,'Invalid native selection identity')
  assert.deepStrictEqual(evidence.coreAll,memberSummary(row.allKeys),'Native all-cut receipt mismatch')
  assert.deepStrictEqual(evidence.coreVisible,memberSummary(row.visibleKeys),'Native visible-cut receipt mismatch')
  assert(row.status!=='ready'||row.resourceInput,'Ready native row omitted its actual resource snapshot')
  if(row.resourceInput)assert.deepStrictEqual(evidence.input,inputSummary(row.resourceInput),'Native consumed input digest mismatch')
  return {canonicalInput:Boolean(row.resourceInput),allMembers:true,visibleMembers:true,
    scope:'Actual core metadata and spatial members; not C API packet publication, source bytes or GPU presentation'}
}
module.exports={inputSummary,memberSummary,validateNative}

'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {StringDecoder}=require('node:string_decoder');
const {evaluatePublicSourceEvidence,isSuccessfulUpstreamResponse}=require('./soak-source-evidence.cjs');
const NETWORK={bytes:128*1024*1024,lines:1_000_000,retain:isSuccessfulUpstreamResponse};
const PROBES={bytes:16*1024*1024,lines:100_000,retain:()=>true};
const MAX_RETAINED=200_000,MAX_LINE=256*1024;
const markets=new Set(['stocks','crypto','options','prediction']);
const sha256=data=>createHash('sha256').update(data).digest('hex');
function createReader(file,budget,final=false){
 const name=path.basename(file),rows=[],decoder=new StringDecoder('utf8'),buffer=Buffer.allocUnsafe(64*1024);
 const digest=final?createHash('sha256'):null;
 let offset=0,lineCount=0,carry='',lastByte,origin;
 return ()=>{
  let info;
  try{info=fs.lstatSync(file);}catch(error){if(!final&&!origin&&error.code==='ENOENT')return {rows};throw error;}
  if(!info.isFile()||info.size>budget.bytes||(final&&info.size<2))throw Error(name+' is linked, empty or over the read budget');
  const fd=fs.openSync(file,'r');
  try{
   const saved=fs.fstatSync(fd);
   if(saved.ino!==info.ino||saved.dev!==info.dev||(origin&&(origin.ino!==saved.ino||origin.dev!==saved.dev))||saved.size<offset)
    throw Error(name+' was replaced or truncated');
   if(saved.size>budget.bytes)throw Error(name+' exceeds the read budget');
   origin=saved;
   while(offset<saved.size){
    const count=fs.readSync(fd,buffer,0,Math.min(buffer.length,saved.size-offset),offset);
    if(count===0)throw Error(name+' was truncated during the read');
    offset+=count;lastByte=buffer[count-1];
    const chunk=buffer.subarray(0,count);digest?.update(chunk);
    const lines=(carry+decoder.write(chunk)).split('\n');carry=lines.pop();
    if(carry.length>MAX_LINE)throw Error(name+' exceeds the line length budget');
    for(const line of lines){
     if(++lineCount>budget.lines||line.length>MAX_LINE)throw Error(name+' exceeds the row or line length budget');
     let row;
     try{row=JSON.parse(line);if(!row||typeof row!=='object'||Array.isArray(row))throw Error('record required');}
     catch{throw Error(name+' contains an invalid record at line '+lineCount);}
     if(budget.retain(row)){if(rows.length>=MAX_RETAINED)throw Error(name+' exceeds the retained evidence budget');rows.push(row);}
    }
   }
   if(final){
    const end=fs.fstatSync(fd);
    if(end.size!==saved.size||end.mtimeMs!==saved.mtimeMs||lastByte!==10)throw Error(name+' changed or contains an incomplete line');
   }
   return {rows,hash:digest?.digest('hex')};
  }finally{fs.closeSync(fd);}
 };
}
function createSoakNetworkProgressReader(file){
 const read=createReader(file,NETWORK);
 return ()=>read().rows;
}
/** Recompute the public-source gate from finalized, local raw files. */
function verifySoakRawEvidence(directory,report){
 if(report?.restarts!==0)throw Error('a zero restart count is required in the final report');
 if(report?.rollingAcceptance?.status!=='passed'||(report.measuredElapsedMs>=300000&&report?.sourceProgressAcceptance?.status!=='passed'))
  throw Error('rolling resource or public-source progress checks did not pass');
 const probes=createReader(path.join(directory,'source-probes.ndjson'),PROBES,true)();
 const network=createReader(path.join(directory,'network.ndjson'),NETWORK,true)();
 if(!Array.isArray(report.sourceProbes)||report.sourceProbes.length!==probes.rows.length||
  sha256(JSON.stringify(report.sourceProbes))!==sha256(JSON.stringify(probes.rows)))throw Error('raw public probes do not match the report');
 for(const row of probes.rows)
  if(!markets.has(row.market)||typeof row.ok!=='boolean'||!/^[a-f0-9]{64}$/.test(row.responseHash||'')||!Number.isFinite(Date.parse(row.at)))
   throw Error('raw public probe is missing market, observation time or response hash evidence');
 const verdict=evaluatePublicSourceEvidence(probes.rows,network.rows,report.measuredElapsedMs);
 if(verdict.status!=='passed')throw Error('independent public-source acceptance failed: '+verdict.reasons.join('; '));
 return {sourceProbesHash:probes.hash,networkHash:network.hash,sourceCoverage:verdict.coverage};
}
module.exports={createSoakNetworkProgressReader,verifySoakRawEvidence};

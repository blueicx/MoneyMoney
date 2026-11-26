'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');

function readBuildIdentity(root,{requireCommit=true}={}){
 const dist=path.join(root,'dist');
 if(!fs.lstatSync(dist).isDirectory())throw Error('fixed build directory must not be linked');
 const digest=createHash('sha256');let commit;
 const walk=dir=>{
  for(const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
   const file=path.join(dir,entry.name),relative=path.relative(dist,file).split(path.sep).join('/');
   if(entry.isDirectory()){walk(file);continue;}
   if(!entry.isFile())throw Error('fixed build contains a linked or unsupported asset');
   const bytes=fs.readFileSync(file);
   if(relative==='build-info.json')commit=JSON.parse(bytes.toString('utf8')).commit;
   digest.update(JSON.stringify([relative,bytes.length])).update(bytes);
  }
 };
 walk(dist);
 if(requireCommit&&!/^[a-f0-9]{40}$/.test(commit||''))throw Error('fixed build commit must be 40 lowercase hex characters');
 return {commit,fingerprint:digest.digest('hex')};
}

module.exports={readBuildIdentity};

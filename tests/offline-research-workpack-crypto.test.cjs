const {test}=require('node:test'),assert=require('node:assert/strict');
const codec=require('../src/web/public/offline-research-workpack-crypto');
const password='offline package test phrase', payload={fixture:'offline-private-data',notes:[{text:'结论'}]};
test('an encrypted package round trips, authenticates its purpose and never contains the plaintext',async()=>{
 const envelope=await codec.encrypt('research',payload,password);
 assert.doesNotMatch(envelope,/offline-private-data|结论|offline package test phrase/);
 assert.deepEqual(await codec.decrypt('research',envelope,password),payload);
 await assert.rejects(codec.decrypt('annotations',envelope,password),/格式或用途/);
 await assert.rejects(codec.decrypt('research',envelope,'different offline package phrase'),/口令错误或内容被篡改/);
 const another=JSON.parse(await codec.encrypt('research',payload,password)), first=JSON.parse(envelope);
 assert.notEqual(another.iv,first.iv);assert.notEqual(another.salt,first.salt);
 const firstByte=first.ciphertext[0];
 first.ciphertext=(firstByte==='A'?'B':'A')+first.ciphertext.slice(1);
 await assert.rejects(codec.decrypt('research',JSON.stringify(first),password),/口令错误或内容被篡改/);
});
test('rejects extra path metadata, wrong fields and oversized ciphertext before performing cryptography',async()=>{
 const salt='AAAAAAAAAAAAAAAAAAAAAA==',iv='AAAAAAAAAAAAAAAA',ciphertext='AAAAAAAAAAAAAAAAAAAAAA==';
 const example={schemaVersion:1,kind:'moneymoney-offline-workpack',purpose:'research',salt,iv,ciphertext};
 await assert.rejects(codec.decrypt('research',JSON.stringify({...example,path:'../fixture'}),password),/格式或用途/);
 await assert.rejects(codec.decrypt('research',JSON.stringify({...example,iterations:9e9}),password),/格式或用途/);
 await assert.rejects(codec.decrypt('research','a'.repeat(codec.maxTextBytes+1),password),/大小/);
 await assert.rejects(codec.encrypt('annotations',{note:'b'.repeat(codec.maxAnnotationBytes)},password),/大小/);
});

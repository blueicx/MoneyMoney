(function(root,factory){
  'use strict';
  if(typeof module==='object'&&module.exports)module.exports=factory(require('node:crypto').webcrypto);
  else root.MoneyOfflineWorkpackCrypto=factory(root.crypto);
})(globalThis,(crypto)=>{
  'use strict';
  const kind='moneymoney-offline-workpack', schemaVersion=1, iterations=600_000;
  const maxResearchBytes=3*1024*1024, maxAnnotationBytes=60*1024, maxTextBytes=Math.ceil((maxResearchBytes+16)/3)*4+512;
  const encoder=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true});
  function limit(purpose){
    if(purpose==='research')return maxResearchBytes;
    if(purpose==='annotations')return maxAnnotationBytes;
    throw Error('工作包格式或用途无效');
  }
  const aad=purpose=>encoder.encode(kind+':'+schemaVersion+':'+purpose);
  function encode(bytes){
    let str='';
    for(let offset=0;offset<bytes.length;offset+=8192)str+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
    return btoa(str);
  }
  function decode(value,maxBytes,exactBytes){
    if(typeof value!=='string'||!value.length||value.length%4!==0||value.length>Math.ceil(maxBytes/3)*4||
       !/^[A-Za-z0-9+/]+={0,2}$/.test(value))throw Error('工作包字段格式或大小无效');
    let str;
    try{str=atob(value);}catch{throw Error('工作包字段格式无效');}
    if(str.length>maxBytes||(exactBytes!==undefined&&str.length!==exactBytes))throw Error('工作包字段大小无效');
    const bytes=Uint8Array.from(str,c=>c.charCodeAt(0));
    if(encode(bytes)!==value)throw Error('工作包字段格式无效');
    return bytes;
  }
  async function derive(password,salt,usage){
    if(!crypto?.subtle)throw Error('此浏览器的当前环境不能使用离线加密');
    if(typeof password!=='string'||password.length>256)throw Error('口令须为 12–256 个 UTF-8 字节');
    const body=encoder.encode(password);
    if(body.length<12||body.length>256)throw Error('口令须为 12–256 个 UTF-8 字节');
    const material=await crypto.subtle.importKey('raw',body,'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations},material,{name:'AES-GCM',length:256},false,[usage]);
  }
  async function encrypt(purpose,payload,password){
    const max=limit(purpose);
    if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('工作包数据格式无效');
    const plaintext=encoder.encode(JSON.stringify(payload));
    if(!plaintext.length||plaintext.length>max)throw Error('工作包大小超过上限');
    if(!crypto?.subtle)throw Error('此浏览器的当前环境不能使用离线加密');
    const salt=crypto.getRandomValues(new Uint8Array(16)), iv=crypto.getRandomValues(new Uint8Array(12));
    const key=await derive(password,salt,'encrypt'), algorithm={name:'AES-GCM',iv,additionalData:aad(purpose),tagLength:128};
    const ciphertext=await crypto.subtle.encrypt(algorithm,key,plaintext);
    return JSON.stringify({schemaVersion,kind,purpose,salt:encode(salt),iv:encode(iv),ciphertext:encode(new Uint8Array(ciphertext))});
  }
  async function decrypt(purpose,serialized,password){
    const max=limit(purpose);
    if(typeof serialized!=='string'||!serialized.length||serialized.length>Math.ceil((max+16)/3)*4+512)throw Error('工作包大小超过上限');
    let envelope;
    try{envelope=JSON.parse(serialized);}catch{throw Error('工作包格式或用途无效');}
    const keys=['schemaVersion','kind','purpose','salt','iv','ciphertext'];
    if(!envelope||typeof envelope!=='object'||Array.isArray(envelope)||Object.keys(envelope).length!==keys.length||
       Object.keys(envelope).some(key=>!keys.includes(key))||envelope.schemaVersion!==schemaVersion||
       envelope.kind!==kind||envelope.purpose!==purpose)throw Error('工作包格式或用途无效');
    const salt=decode(envelope.salt,16,16),iv=decode(envelope.iv,12,12),ciphertext=decode(envelope.ciphertext,max+16);
    if(ciphertext.length<=16)throw Error('工作包密文长度无效');
    const key=await derive(password,salt,'decrypt');
    let data;
    try{
      const original=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad(purpose),tagLength:128},key,ciphertext);
      data=JSON.parse(decoder.decode(original));
    }catch{throw Error('工作包口令错误或内容被篡改');}
    if(!data||typeof data!=='object'||Array.isArray(data))throw Error('工作包数据格式无效');
    return data;
  }
  return Object.freeze({encrypt,decrypt,maxResearchBytes,maxAnnotationBytes,maxTextBytes});
});

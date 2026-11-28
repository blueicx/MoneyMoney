const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
require('ts-node/register/transpile-only');
const {FinancialTextIndex}=require('../src/storage/financial-text-index');
function fixture(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mm-filing-confirmation-'));
 const filename=path.join(root,'isolated.sqlite'),index=new FinancialTextIndex(filename);
 const document=index.index({instrument:'stock:us:AAPL',accession:'0000320193-25-000001',form:'10-K',
  sourceUrl:'https://www.sec.gov/Archives/edgar/data/320193/000032019325000001/report.htm',
  publishedAt:'2025-01-01T00:00:00Z',retrievedAt:'2025-01-02T00:00:00Z',
  text:'Item 1. Business\n\nSaved original business evidence.\n\nItem 1A. Risk Factors\n\nSaved original risk evidence.'});
 const section=index.sections(document.id).find(row=>row.sectionKey==='item-1a-risk-factors');
 const input={documentId:document.id,sectionKey:section.sectionKey,startParagraph:section.endParagraph,endParagraph:section.endParagraph,
  body:'Review this saved disclosure.',author:'owner',expectedVersion:0,idempotencyKey:'annotation-draft-request-0001'};
 return {root,filename,index,document,section,input,close(){if(index.db.open)index.close();fs.rmSync(root,{recursive:true,force:true});}};
}
test('annotation preview binds the selected source and text while SQLite forbids every write',()=>{
 const f=fixture();try{
  f.index.db.pragma('query_only=ON');
  const preview=f.index.previewAnnotation(f.input);
  assert.equal(preview.documentHash,f.document.contentHash);assert.equal(preview.sectionHash,f.section.contentHash);
  assert.equal(preview.input.author,'owner');assert.equal(preview.input.expectedVersion,0);
  assert.match(preview.text,/Saved original risk evidence/);assert.match(preview.contentHash,/^[a-f0-9]{64}$/);
  assert.equal(f.index.annotations(f.document.id).length,0);
  const changed=f.index.previewAnnotation({...f.input,body:'Another interpretation.'});assert.notEqual(changed.contentHash,preview.contentHash);
 }finally{f.close();}
});
test('annotation preview refuses wrong versions, invalid source ranges and unknown documents',()=>{
 const f=fixture();try{
  assert.throws(()=>f.index.previewAnnotation({...f.input,expectedVersion:1}),/版本/);
  assert.throws(()=>f.index.previewAnnotation({...f.input,startParagraph:0}),/段落/);
  assert.throws(()=>f.index.previewAnnotation({...f.input,body:''}),/批注/);
  assert.throws(()=>f.index.previewAnnotation({...f.input,documentId:'filing-text-'+'f'.repeat(32)}),/未找到/);
 }finally{f.close();}
});
test('annotation preview refuses altered paragraphs and never repairs missing saved sections',()=>{
 const f=fixture();try{
  f.index.db.prepare('UPDATE financial_text_chunks SET text=? WHERE document_id=? AND paragraph=?').run('Replaced text.',f.document.id,f.section.endParagraph);
  assert.throws(()=>f.index.previewAnnotation(f.input),/Hash/);
  f.index.db.prepare('DELETE FROM financial_text_sections WHERE document_id=?').run(f.document.id);
  f.index.db.pragma('query_only=ON');
  assert.throws(()=>f.index.previewAnnotation(f.input),/章节证据缺失/);
  assert.equal(f.index.db.prepare('SELECT COUNT(*) AS n FROM financial_text_sections').get().n,0);
 }finally{f.close();}
});
test('confirmed annotation and audit commit together, repeat once, and reject stale versions',()=>{
 const f=fixture();try{
  const preview=f.index.previewAnnotation(f.input),requestHash='a'.repeat(64);
  const saved=f.index.confirmAnnotation(f.input,preview.contentHash,requestHash);
  assert.equal(saved.revision,1);
  assert.deepEqual(f.index.confirmAnnotation(f.input,preview.contentHash,requestHash),saved);
  assert.equal(f.index.db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n,1);
  const {buildAuditTimeline}=require('../src/features/audit-timeline');
  const audit=f.index.db.prepare('SELECT * FROM audit_log').get();
  assert.equal(buildAuditTimeline({entries:[audit]}).events[0].category,'research');
  assert.throws(()=>f.index.confirmAnnotation({...f.input,idempotencyKey:'another-confirm-request'},preview.contentHash,'b'.repeat(64)),/版本/);
  assert.throws(()=>f.index.confirmAnnotation({...f.input,body:'Changed'},preview.contentHash,requestHash),/幂等|确认/);
 }finally{f.close();}
});
test('audit failure rolls back a confirmed annotation and version',()=>{
 const f=fixture();try{
  const preview=f.index.previewAnnotation(f.input);
  f.index.db.exec("CREATE TRIGGER reject_annotation_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END;");
  assert.throws(()=>f.index.confirmAnnotation(f.input,preview.contentHash,'c'.repeat(64)),/audit failure/);
  assert.equal(f.index.annotations(f.document.id).length,0);
  assert.equal(f.index.previewAnnotation(f.input).input.expectedVersion,0);
 }finally{f.close();}
});
test('annotation confirmation binds actor, input, source, expiry and survives a signed retry',()=>{
 const {FilingAnnotationConfirmation}=require('../src/features/filing-annotation-confirmation');
 const f=fixture();let now=Date.now();const key=Buffer.alloc(32,9);
 try{
  let service=new FilingAnnotationConfirmation(()=>f.index,key,()=>now);
  const preview=service.preview(f.input),proof={expiresAt:preview.expiresAt,previewHash:preview.preview.contentHash,previewToken:preview.previewToken,acknowledge:true};
  assert.throws(()=>service.confirm({...f.input,author:'another-admin'},proof),/签名/);
  assert.throws(()=>service.confirm({...f.input,body:'changed'},proof),/签名/);
  assert.throws(()=>service.confirm(f.input,{...proof,acknowledge:false}),/明确确认/);
  assert.throws(()=>service.confirm(f.input,{...proof,previewToken:'0'.repeat(64)}),/签名/);
  now=preview.expiresAt;assert.throws(()=>service.confirm(f.input,proof),/过期/);now-=1000;
  const record=service.confirm(f.input,proof);assert.equal(record.revision,1);
  service=new FilingAnnotationConfirmation(()=>f.index,key,()=>now+600000);
  assert.deepEqual(service.confirm(f.input,proof),record,'expired, already committed requests retry without another append');
  assert.equal(f.index.annotations(f.document.id).length,1);
 }finally{f.close();}
});
test('two SQLite connections reject a stale confirmation and a separate process replays only the committed receipt',()=>{
 const {FilingAnnotationConfirmation}=require('../src/features/filing-annotation-confirmation');
 const {spawnSync}=require('node:child_process');const f=fixture();let peer;
 try{
  const service=new FilingAnnotationConfirmation(()=>f.index,Buffer.alloc(32,7));
  peer=new FinancialTextIndex(f.filename);const second=new FilingAnnotationConfirmation(()=>peer,Buffer.alloc(32,7));
  const draft=service.preview(f.input),competingInput={...f.input,idempotencyKey:'competing-annotation-request'},competing=second.preview(competingInput);
  const proof={expiresAt:draft.expiresAt,previewHash:draft.preview.contentHash,previewToken:draft.previewToken,acknowledge:true};
  const saved=service.confirm(f.input,proof);
  assert.throws(()=>second.confirm(competingInput,{expiresAt:competing.expiresAt,previewHash:competing.preview.contentHash,previewToken:competing.previewToken,acknowledge:true}),/版本/);
  peer.close();peer=null;f.index.close();
  const code=`require('ts-node/register/transpile-only');const {FinancialTextIndex}=require('./src/storage/financial-text-index');const {FilingAnnotationConfirmation}=require('./src/features/filing-annotation-confirmation');const {input,proof}=JSON.parse(process.argv[2]);const index=new FinancialTextIndex(process.argv[1]);try{const service=new FilingAnnotationConfirmation(()=>index,Buffer.alloc(32,7),()=>proof.expiresAt+1);process.stdout.write(JSON.stringify(service.confirm(input,proof)));}finally{index.close();}`;
  const child=spawnSync(process.execPath,['-e',code,f.filename,JSON.stringify({input:f.input,proof})],{cwd:process.cwd(),env:{...process.env},encoding:'utf8',timeout:15000});
  assert.equal(child.status,0,child.stderr);assert.deepEqual(JSON.parse(child.stdout),saved);
 }finally{peer?.close();f.close();}
});

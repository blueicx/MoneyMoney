const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),Database=require('better-sqlite3');
require('ts-node/register/transpile-only');
const {FinancialTextIndex}=require('../src/storage/financial-text-index');
function fixture(){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mm-index-confirm-')),file=path.join(dir,'state.sqlite'),index=new FinancialTextIndex(file);return {file,index,input:{instrument:'stock:us:AAPL',accession:'0000320193-25-000001',form:'10-K',sourceUrl:'https://www.sec.gov/Archives/edgar/data/320193/000032019325000001/fixture.htm',publishedAt:'2025-01-01T00:00:00Z',retrievedAt:'2025-01-02T00:00:00Z',text:'Item 1. Business\n\nIsolated filing content for explicit indexing confirmation.'}};}
test('filing index preparation is read-only, and confirmed text, receipt and audit are atomic',()=>{
 const f=fixture(),db=new Database(f.file);try{
  f.index.db.pragma('query_only=ON');const preview=f.index.previewIndex(f.input);assert.equal(preview.revision,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM financial_text_documents').get().n,0);f.index.db.pragma('query_only=OFF');
  db.exec("CREATE TRIGGER deny_index_audit BEFORE INSERT ON audit_log WHEN NEW.action='research-filing-index-confirmed' BEGIN SELECT RAISE(ABORT,'injected audit failure'); END");
  assert.throws(()=>f.index.confirmIndex(f.input,preview.contentHash,0,'index-request-00001','a'.repeat(64),'owner'),/audit failure/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM financial_text_documents').get().n,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM financial_text_index_receipts').get().n,0);
  db.exec('DROP TRIGGER deny_index_audit');const record=f.index.confirmIndex(f.input,preview.contentHash,0,'index-request-00001','a'.repeat(64),'owner');assert.equal(record.contentHash,preview.document.contentHash);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM audit_log').get().n,1);
  const reopened=new FinancialTextIndex(f.file);try{assert.equal(reopened.confirmedIndex('index-request-00001','a'.repeat(64),'owner').id,record.id);assert.throws(()=>reopened.confirmedIndex('index-request-00001','b'.repeat(64),'owner'),/幂等|凭据/);}finally{reopened.close();}
 }finally{db.close();f.index.close();}
});
test('filing index confirmation rejects competing directories and changed downloads',()=>{
 const f=fixture();try{
  const draft=f.index.previewIndex(f.input);
  assert.throws(()=>f.index.confirmIndex({...f.input,text:f.input.text+' changed'},draft.contentHash,draft.revision,'index-request-00001','a'.repeat(64),'owner'),/Hash|变化/);
  const second=new FinancialTextIndex(f.file);try{second.index({...f.input,instrument:'stock:us:MU'});}finally{second.close();}
  assert.throws(()=>f.index.confirmIndex(f.input,draft.contentHash,draft.revision,'index-request-00001','a'.repeat(64),'owner'),/版本/);
 }finally{f.index.close();}
});
test('index drafts bind actor, request, signature and expiry while completed retries survive restart',()=>{
 const f=fixture();let now=Date.parse('2026-01-01T00:00:00Z');try{
  const {FilingIndexConfirmation}=require('../src/features/filing-index-confirmation'),key=Buffer.alloc(32,9);
  const service=new FilingIndexConfirmation(()=>f.index,key,()=>now),d=service.preview(f.input,'owner','index-service-00001');
  const proof={draftId:d.draftId,expiresAt:d.expiresAt,previewHash:d.preview.contentHash,previewToken:d.previewToken,acknowledge:true,expectedRevision:d.revision};
  assert.equal(f.index.document(d.preview.document.id),null);
  assert.throws(()=>service.confirm(proof,'owner','other-request-00001'),/签名/);
  assert.throws(()=>service.confirm(proof,'other-owner','index-service-00001'),/签名/);
  assert.throws(()=>service.confirm({...proof,acknowledge:false},'owner','index-service-00001'),/明确确认/);
  assert.throws(()=>new FilingIndexConfirmation(()=>f.index,key,()=>now).confirm(proof,'owner','index-service-00001'),/草稿|预览/);
  now=d.expiresAt;assert.throws(()=>service.confirm(proof,'owner','index-service-00001'),/过期/);now-=1000;
  const record=service.confirm(proof,'owner','index-service-00001');now+=600000;
  assert.equal(new FilingIndexConfirmation(()=>f.index,key,()=>now).confirm(proof,'owner','index-service-00001').id,record.id);
  const db=new Database(f.file);try{db.prepare('UPDATE financial_text_chunks SET text=? WHERE document_id=?').run('tampered',record.id);}finally{db.close();}
  assert.throws(()=>service.confirm(proof,'owner','index-service-00001'),/凭据|变化/);
 }finally{f.index.close();}
});

test('unconfirmed downloads are bounded, frozen in memory, and completed receipts work in a separate process',()=>{
 const f=fixture();try{
  const {FilingIndexConfirmation}=require('../src/features/filing-index-confirmation'),key=Buffer.alloc(32,4),service=new FilingIndexConfirmation(()=>f.index,key),drafts=[];
  for(let i=0;i<5;i++)drafts.push(service.preview(f.input,'owner','bounded-request-000'+i));
  const proof=d=>({draftId:d.draftId,expiresAt:d.expiresAt,previewHash:d.preview.contentHash,previewToken:d.previewToken,acknowledge:true,expectedRevision:d.revision});
  assert.throws(()=>service.confirm(proof(drafts[0]),'owner','bounded-request-0000'),/草稿|预览/);
  const originalText=f.input.text;f.input.text='Changed after download preview';const saved=service.confirm(proof(drafts[4]),'owner','bounded-request-0004');
  assert.equal(saved.contentHash,require('node:crypto').createHash('sha256').update(originalText).digest('hex'));
  const code="require('ts-node/register/transpile-only');const {FinancialTextIndex}=require('./src/storage/financial-text-index');const {FilingIndexConfirmation}=require('./src/features/filing-index-confirmation');const p=JSON.parse(process.argv[2]),i=new FinancialTextIndex(process.argv[1]);try{process.stdout.write(JSON.stringify(new FilingIndexConfirmation(()=>i,Buffer.alloc(32,4),()=>p.expiresAt+1).confirm(p,'owner','bounded-request-0004')));}finally{i.close();}";
  const child=require('node:child_process').spawnSync(process.execPath,['-e',code,f.file,JSON.stringify(proof(drafts[4]))],{cwd:process.cwd(),env:process.env,encoding:'utf8'});
  assert.equal(child.status,0,child.stderr);assert.equal(JSON.parse(child.stdout).id,saved.id);
 }finally{f.index.close();}
});

const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
require('ts-node/register/transpile-only');
const {scheduledReportSearchDocument,REPORT_SEARCH_BYTES}=require('../src/features/scheduled-report-search-document');
const values={
 schemaVersion:1,project:{id:'project-1',market:'stocks',version:3,title:'冻结报告',question:'原问题',hypothesis:'唯一冻结假设',acceptance:'结果边界'},
 retrospective:{projectId:'project-1',market:'stocks',projectVersion:3,columns:[{id:'evidence-1',reason:'冻结参考口径'}]},
 conclusions:[{text:'没有已观察样本可解释'}],openReviews:[{reason:'仍然缺少清洗证据'}]
};
const scope={id:'run-1',projectId:'project-1',market:'stocks',generatedAt:'2026-11-28T02:00:00.000Z'};
const bytes=body=>Buffer.from(JSON.stringify({...body,contentHash:createHash('sha256').update(JSON.stringify(body)).digest('hex')}));
test('scheduled report indexing retains the frozen narrative and evidence under its recorded scope',()=>{
 const document=scheduledReportSearchDocument(bytes(values),scope);
 assert.equal(document.type,'report');assert.equal(document.projectId,scope.projectId);assert.equal(document.ownerAdmin,true);
 for(const value of ['唯一冻结假设','冻结参考口径','仍然缺少清洗证据'])assert.match(document.text,new RegExp(value));
 const altered=Buffer.from(bytes(values).toString().replace('唯一冻结假设','已被替换的假设'));
 assert.throws(()=>scheduledReportSearchDocument(altered,scope),/Hash/);
 assert.throws(()=>scheduledReportSearchDocument(bytes(values),{...scope,market:'crypto'}),/身份/);
 assert.throws(()=>scheduledReportSearchDocument(Buffer.alloc(REPORT_SEARCH_BYTES+1),scope),/索引范围/);
});

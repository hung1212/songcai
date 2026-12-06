import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDocument,summarize} from '../src/core/parser.js';
import {reviewInput,validateCandidate,assistanceFor,validateReply} from '../src/core/ai-review.js';
import {upgradeDocument} from '../src/core/parser-upgrade.js';
import {settleDocuments,defaultOdds} from '../src/core/settlement.js';
import {PARSER_VERSION} from '../src/core/business-syntax.js';
import {issueDetails} from '../src/core/issue-details.js';
const date='2026-11-24';
const doc=text=>({id:'decimal',name:'负责人',text,businessDate:date});
const parse=text=>parseDocument(text,doc(text));
const errors=p=>p.issues.filter(i=>i.severity!=='warning');

test('截图小数正常计入65元，仅弱提示并保留原文行号及玩家',()=>{
 const text='瓜娃子：\n澳门\n包牛各号2.5\n15.39.11.35.27各10元\n03、5元';
 const p=parse(text),issue=p.issues.find(i=>i.code==='DECIMAL_AMOUNT');
 assert(issue);assert.equal(issue.severity,'warning');assert.equal(issue.line,3);assert.equal(issue.endLine,3);assert.equal(issue.raw,'包牛各号2.5');assert.equal(issue.player,'瓜娃子');
 assert.deepEqual(errors(p),[]);assert.equal(p.coverage[2].status,'parsed');assert.equal(summarize([p]).totalCents,6500);assert.deepEqual(p.bets[0].markets,['新']);assert.equal(p.bets[0].unitCents,250);
 const detail=issueDetails(issue);assert.equal(detail.title,'投注金额含小数点');assert.match(detail.suggestion,/正常计入/);assert.match(detail.suggestion,/不影响结算/);
 assert.deepEqual(reviewInput(doc(text)).items,[]);
});

test('逐号每组每肖、分类、包号总额及中文数量单位的小数精确计账并弱提示',()=>{
 for(const [text,total] of [['包牛各号2.5',1000],['01各0.5',50],['01各5.0元',500],['01每号2.50',250],['牛数2.5',1000],['牛2.5',250],['牛2.5百',25000],['红波2.5',250],['大数200.50',20050],['包牛2.52',252],['2.52元包牛',252],['特肖2.5元牛',250],['二中二01 02各组2.5',250],['三连肖兔蛇羊组0.5',50],['特包龙虎各2.52一肖',504],['45 2.5元',250],['45各２．５０米',250],['01（2.5）',250],['01各2.5百',25000]]){
  const p=parse(text);assert.deepEqual(errors(p),[],text);assert.equal(summarize([p]).totalCents,total,text);assert.equal(p.issues.filter(i=>i.code==='DECIMAL_AMOUNT'&&i.severity==='warning').length,1,text);assert.deepEqual(reviewInput(doc(text)).items,[],text);
 }
 for(const text of ['01各1.234','牛2.555','45 2.555元','01各-0.5','01各0.00','01各.5']){const p=parse(text);assert(errors(p).length,text);assert.equal(p.bets.length,0,text);assert(!p.issues.some(i=>i.code==='DECIMAL_AMOUNT'),text);}
 for(const text of ['包牛2.5','包龙40.01','包单数1100.01'])assert(parse(text).issues.some(i=>i.code==='PACKAGE_SPLIT_PRECISION'),text);
});

test('同句和续行小数及整数都正常计账，提示准确关联投注和行号',()=>{
 const same=parse('包牛各号2.5米，03各5，45各20');
 assert.deepEqual(errors(same),[]);assert.equal(summarize([same]).totalCents,3500);assert.equal(same.issues.filter(i=>i.code==='DECIMAL_AMOUNT').length,1);assert.deepEqual(same.issues[0].affectedBetIds,[same.bets[0].id]);
 const continued=parse('包牛\n每号2.5\n03各5');
 assert.deepEqual(errors(continued),[]);assert.equal(summarize([continued]).totalCents,1500);assert.deepEqual(continued.issues.filter(i=>i.code==='DECIMAL_AMOUNT').map(i=>[i.line,i.endLine]),[[1,2]]);
 const categories=parse('包猪数+绿波数各0.25');assert.equal(summarize([categories]).totalCents,500);assert.equal(categories.issues.length,1);
});

test('号码点号和金额旁分隔点不误报，整数总额均分产生小数单价不提示',()=>{
 for(const [text,total] of [['06.18.30.42各20米',8000],['04.40各75元',15000],['01各15.米',1500],['01各.5.米',500],['15.100米',10000],['包牛10',1000],['牛数+红波数各5',10500]]){
  const p=parse(text);assert.deepEqual(p.issues,[],text);assert.equal(summarize([p]).totalCents,total,text);
 }
 assert.equal(parse('包牛10').bets[0].unitCents,250);
});

test('小数不强制AI，手动核验精确金额可通过，删点截断或改价不能通过',()=>{
 const d=doc('包牛各号2.5'),item=reviewInput(d,'all').items[0];assert.equal(item.required,false);assert.deepEqual(reviewInput(d).items,[]);
 const candidate=(amount,evidence='2.5')=>({bets:[{markets:['新'],play:'特码',selection:'牛',basis:'每号',amount,evidence:{market:'',play:'',selection:'牛',amount:evidence}}]});
 assert.equal(validateCandidate(candidate('2.5'),item,d).totalCents,1000);
 for(const amount of ['2','25','3'])assert.throws(()=>validateCandidate(candidate(amount),item,d),/金额与原文/);
 assert.throws(()=>validateCandidate(candidate('2','2'),item,d));
 const reply=validateReply({items:[{line:1,candidates:[candidate('2.5')]}]},[item],d);assert.equal(reply[0].status,'agree');
});

test('升级移除旧小数待处理核验，保留原文，正常结算小数投注并保留赔付分位',()=>{
 const d=doc('包牛各号2.5');d.parserVersion='parser-20261124-1';
 d.assistance={...assistanceFor(d,[{line:1,source:d.text,status:'failed',required:true}]),version:'semantic-20261124-1'};
 const before=JSON.stringify(d),upgraded=upgradeDocument(d),p=parseDocument(upgraded.text,upgraded);
 assert.equal(upgraded.parserVersion,PARSER_VERSION);assert.equal(upgraded.text,d.text);assert.equal(JSON.stringify(d),before);assert.deepEqual(errors(p),[]);assert.equal(summarize([p]).totalCents,1000);
 const odds=defaultOdds();odds.rates['special-number'].rate='1.005';
 const result=settleDocuments([parse('45各2.5')],{新:{market:'新',date,issue:'2026328',numbers:[1,2,3,4,5,6,45]}},{新:odds},date);
 assert.equal(result.complete,true);assert.equal(result.stakeCents,250);assert.equal(result.payoutCents,251);
});

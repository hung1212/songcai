import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDocument,summarize} from '../src/core/parser.js';
import {cleanBetText} from '../src/core/bet-text.js';
import {reviewInput,validateCandidate,assistanceFor} from '../src/core/ai-review.js';
import {upgradeDocument,reviewSettlement} from '../src/core/parser-upgrade.js';
import {settleDocuments,defaultOdds} from '../src/core/settlement.js';
const date='2026-11-24',source='澳34/46/25/37/49各十块錢';
const doc=text=>({id:'amount-integrity',name:'负责人',text,businessDate:date});
const parse=text=>parseDocument(text,doc(text));

test('截图各十块錢为五号各10共50，49完整保留为选号',()=>{
  const text='瓜娃子：\n'+source,p=parse(text),b=p.bets[0];
  assert.deepEqual(p.issues,[]);assert.equal(p.bets.length,1);assert.deepEqual(b.values,[34,46,25,37,49]);assert.equal(b.unitCents,1000);assert.equal(b.count,5);assert.equal(b.totalCents,5000);assert.equal(b.raw,source);assert.equal(b.player,'瓜娃子');assert.equal(b.line,2);assert.deepEqual(b.markets,['新']);
  assert(!p.metadata.some(m=>m.kind==='无关文字'&&m.text.includes('十')));
});

test('末号01至49、各种分隔符、金额字形及货币字形不会改变单价或漏号',()=>{
  for(let last=1;last<=49;last++)for(const separator of ['/','\\','、',' '])for(const currency of ['块钱','塊錢','块銭','元'])for(const price of ['十','１０','壹拾']){
    const numbers=[34,46,25,37,last],text='澳'+numbers.join(separator)+'各'+price+currency,p=parse(text);
    assert.deepEqual(p.issues,[],text);assert.deepEqual(p.bets[0].values,numbers,text);assert.equal(p.bets[0].unitCents,1000,text);assert.equal(summarize([p]).totalCents,5000,text);
  }
});

test('未知金额文字不能被当作无关文字删除，错误片段不计账',()=>{
  for(const suffix of ['各十块蚊','各十块錢呀','各十未知币','每号十蚊','买十蚊']){
    const text='澳34/46/25/37/49'+suffix,cleaned=cleanBetText(text),p=parse(text);
    assert(cleaned.text.includes(suffix),text);assert(!cleaned.ignored.some(s=>s.includes('十')),text);assert(p.issues.some(i=>i.severity==='error'),text);assert.equal(summarize([p]).totalCents,0,text);
  }
  const p=parse('澳34/46/25/37/49各十块蚊，03各5元');
  assert(p.issues.length);assert.deepEqual(p.bets.map(b=>b.values),[[3]]);assert.equal(summarize([p]).totalCents,500);
});

test('纯号码列表缺价时待处理，不把末号作为金额；明确续行单价正常绑定',()=>{
  for(const separator of ['/','\\','、',',','，','.','-','·',' ']){
    const list=[34,46,25,37,49].join(separator),p=parse('澳'+list);
    assert(p.issues.some(i=>i.code==='MISSING_AMOUNT'),list);assert.equal(summarize([p]).totalCents,0,list);
    const continued=parse('澳'+list+'\n各十块錢');assert.deepEqual(continued.issues,[],list);assert.equal(continued.bets[0].unitCents,1000);assert.equal(continued.bets[0].count,5);
  }
});

test('AI不能把49选号改作金额，即使删去49后选号与金额证据不重叠',()=>{
  const d=doc(source),item=reviewInput(d,'all').items[0];
  const wrong={markets:['新'],play:'特码',selection:'34/46/25/37',basis:'每号',amount:'49',evidence:{market:'澳',play:'',selection:'34/46/25/37',amount:'49'}};
  assert.throws(()=>validateCandidate({bets:[wrong]},item,d),/原文选号|选号.*重叠/);
  const correct={...wrong,selection:'34/46/25/37/49',amount:'10',evidence:{...wrong.evidence,selection:'34/46/25/37/49',amount:'十'}};
  assert.equal(validateCandidate({bets:[correct]},item,d).totalCents,5000);
});

test('升级使旧错误核验失效，原文重算50元，历史快照仍保留并可核对差异',()=>{
  const d=doc(source);d.parserVersion='parser-20261123-2';
  d.assistance={...assistanceFor(d,[{line:1,source,status:'accepted',replacement:'34 46 25 37各49'}]),version:'semantic-20261123-2'};
  const upgraded=upgradeDocument(d);assert.equal(upgraded.text,source);assert.equal(summarize([parseDocument(upgraded.text,upgraded)]).totalCents,5000);
  const old=parse('澳34 46 25 37各49');old.originalText=source;old.parserVersion='parser-20261123-2';
  const draws={新:{market:'新',date,issue:'2026328',numbers:[1,2,3,4,5,6,49]}},odds={新:defaultOdds()};
  const snapshot={inputs:{documents:[old],date,draws,settings:{odds}},result:settleDocuments([old],draws,odds,date)},before=JSON.stringify(snapshot);
  const comparison=reviewSettlement(snapshot);assert(comparison.required);assert.equal(comparison.beforeStakeCents,19600);assert.equal(comparison.afterStakeCents,5000);assert.equal(comparison.beforePayoutCents,0);assert.equal(comparison.afterPayoutCents,47000);assert.equal(JSON.stringify(snapshot),before);
});

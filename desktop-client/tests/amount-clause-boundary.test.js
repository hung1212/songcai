import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDocument,summarize} from '../src/core/parser.js';
import {ruleForDate} from '../src/core/rules.js';
import {defaultOdds,settleDocuments} from '../src/core/settlement.js';
import {reviewInput,validateCandidate,validateReply,assistanceFor,currentReviewItems} from '../src/core/ai-review.js';
import {upgradeDocument,reviewSettlement} from '../src/core/parser-upgrade.js';
import {statementEvidence} from '../src/core/business-syntax.js';
import {highlightText} from '../src/core/highlight.js';
const date='2026-12-04',source='兔狗各30.马猪各50米';
const doc=(text=source,businessDate=date)=>({id:'amount-boundary',name:'副号',text,businessDate});
const parse=(text=source,day=date)=>parseDocument(text,doc(text,day));
const valid=(text=source,day=date)=>{const p=parse(text,day);assert.deepEqual(p.issues.filter(i=>i.severity!=='warning'),[],text);return p;};
const pools=day=>{const z=ruleForDate(day).zodiac;return [[...z.兔,...z.狗],[...z.马,...z.猪]];};

test('截图拆成兔狗8号各30和马猪9号各50，共690元，30不再参与选号',()=>{
 const p=valid('副号：'+source);assert.deepEqual(p.issues,[]);assert.equal(p.bets.length,2);
 assert.deepEqual(p.bets.map(b=>[b.playType,b.basis,b.count,b.unitCents,b.totalCents]),[['special-number','每号',8,3000,24000],['special-number','每号',9,5000,45000]]);
 assert.deepEqual(p.bets.map(b=>b.values),pools(date));assert(p.bets.every(b=>b.player==='副号'&&b.raw==='副号：'+source&&b.line===1&&!b.values.includes(30)));
 assert.equal(summarize([p]).totalCents,69000);assert.deepEqual(reviewInput(doc()).items,[]);
 const evidence=statementEvidence(source);assert(evidence.some(e=>e.field==='amount'&&e.quote==='30'));assert(!evidence.some(e=>e.field==='selection'&&e.quote==='30'));
 const tokens=highlightText(source);assert.equal(tokens.map(t=>t.text).join(''),source);assert.deepEqual(tokens.filter(t=>t.kind==='amount').map(t=>t.text),['30','50']);
});

test('点号有无空格、全角、中文单价及三笔相邻生肖保持各自单价',()=>{
 for(const text of [source,'兔狗各30. 马猪各50米','兔狗各30 .马猪各50米','兔狗各３０．马猪各５０米','兔狗各三十.马猪各五十米','兔狗各30。马猪各50米','兔狗各30元.马猪各50米']){
  const p=valid(text);assert.equal(p.bets.length,2,text);assert.deepEqual(p.bets.map(b=>b.unitCents),[3000,5000],text);assert.equal(summarize([p]).totalCents,69000,text);
 }
 const p=valid(source+'.牛羊各20');assert.deepEqual(p.bets.map(b=>b.unitCents),[3000,5000,2000]);assert.equal(summarize([p]).totalCents,85000);
 for(let price=1;price<=49;price++){
  const p=valid('兔狗各'+price+'.马猪各50米');assert.deepEqual(p.bets.map(b=>b.values),pools(date));assert.equal(summarize([p]).totalCents,8*price*100+45000);
 }
});

test('真实小数、号码分隔点及金额后数字起注的既有语法不改变',()=>{
 const p=valid('兔狗各30.5.马猪各50米');assert.deepEqual(p.bets.map(b=>b.unitCents),[3050,5000]);assert.equal(summarize([p]).totalCents,69400);assert.equal(p.issues.filter(i=>i.code==='DECIMAL_AMOUNT').length,1);
 const q=valid('兔狗各30.50马猪各50米');assert.deepEqual(q.bets.map(b=>b.unitCents),[3050,5000]);
 const list=valid('04.16.28.40.30各50米');assert.deepEqual(list.bets[0].values,[4,16,28,40,30]);assert.equal(list.bets[0].unitCents,5000);
 assert.deepEqual(valid('兔狗各30. 03各50米').bets.map(b=>b.unitCents),[3000,5000]);
 for(const text of ['兔狗各30.123','兔狗各30.123.马猪各50米'])assert(parse(text).issues.some(i=>i.severity!=='warning'),text);
});

test('不明确多单价片段不再把前笔金额当选号，完整后笔仍正常计入',()=>{
 for(const text of ['兔狗各30..马猪各50米']){
  const p=parse(text);assert(p.issues.some(i=>i.code==='AMOUNT_BOUNDARY'),text);assert.equal(summarize([p]).totalCents,0,text);
 }
 const duplicate=parse('兔狗各30各50米');assert(duplicate.issues.some(i=>i.code==='MISSING_SELECTION'));assert.equal(summarize([duplicate]).totalCents,24000);assert(duplicate.bets.every(b=>!b.values.includes(30)));
 const p=parse('兔狗各三十块蚊，马猪各50米');assert(p.issues.some(i=>i.severity!=='warning'));assert.deepEqual(p.bets.map(b=>b.values),[pools(date)[1]]);assert.equal(summarize([p]).totalCents,45000);
});

test('玩家市场、跨农历年和跨行原文位置保持，各笔赔付使用原单价',()=>{
 for(const day of ['2026-02-16','2026-02-17','2027-02-06','2028-03-01']){const p=valid(source,day),v=pools(day);assert.deepEqual(p.bets.map(b=>b.values),v);assert.equal(summarize([p]).totalCents,v[0].length*3000+v[1].length*5000);}
 const p=valid('副号：香港'+source);assert(p.bets.every(b=>b.player==='副号'&&b.markets.join()==='港'));
 const numbered=valid('副号：\n\n'+source);assert(numbered.bets.every(b=>b.line===3&&b.endLine===3&&b.raw===source));
 const settle=(parsed,special)=>settleDocuments([parsed],{新:{market:'新',date,issue:'2026338',numbers:[2,3,5,6,7,10,special]}},{新:defaultOdds()},date);
 assert.equal(settle(valid(),30).payoutCents,0);assert.equal(settle(valid(),4).payoutCents,141000);assert.equal(settle(valid(),1).payoutCents,235000);
});

test('AI须保留两笔金额与选号，不允许复用旧900元解释',()=>{
 const d=doc(),item=reviewInput(d,'all').items[0];
 const make=(selection,amount)=>({markets:['新'],play:'特码',selection,basis:'每号',amount,evidence:{market:'',play:'',selection,amount}});
 const correct={bets:[make('兔狗','30'),make('马猪','50')]};assert.equal(validateCandidate(correct,item,d).totalCents,69000);assert.equal(validateReply({items:[{line:1,candidates:[correct]}]},[item],d)[0].status,'agree');
 for(const candidate of [{bets:[make('兔狗','50'),make('马猪','50')]},{bets:[make('马猪','50')]},{bets:[{...make('兔狗各30.马猪','50'),selection:'兔狗30马猪'}]}])assert.throws(()=>validateCandidate(candidate,item,d));
});

test('旧错误AI核验升级失效，历史快照保留并显示900到690及赔付差异',()=>{
 const d=doc();d.parserVersion='parser-20261203-1';d.assistance={...assistanceFor(d,[{line:1,source,status:'accepted',replacement:'兔狗30马猪各50'}]),version:'semantic-20261203-1'};
 const before=JSON.stringify(d),next=upgradeDocument(d);assert.equal(JSON.stringify(d),before);assert.equal(next.text,source);assert.deepEqual(currentReviewItems(next),[]);assert.equal(summarize([parseDocument(next.text,next)]).totalCents,69000);
 const old=parse('04.16.28.40.09.21.33.45.30.01.13.25.37.49.08.20.32.44各50');old.originalText=source;old.parserVersion='parser-20261203-1';
 const draws={新:{market:'新',date,issue:'2026338',numbers:[2,3,5,6,7,10,30]}},odds={新:defaultOdds()};
 const snapshot={inputs:{documents:[old],date,draws,settings:{odds}},result:settleDocuments([old],draws,odds,date)},prior=JSON.stringify(snapshot),review=reviewSettlement(snapshot);
 assert(review.required);assert.equal(review.beforeStakeCents,90000);assert.equal(review.afterStakeCents,69000);assert.equal(review.beforePayoutCents,235000);assert.equal(review.afterPayoutCents,0);assert.equal(JSON.stringify(snapshot),prior);
});

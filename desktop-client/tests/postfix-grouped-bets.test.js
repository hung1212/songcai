import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDocument,summarize,senderHeader} from '../src/core/parser.js';
import {reviewInput,validateCandidate,assistanceFor,currentReviewItems} from '../src/core/ai-review.js';
import {upgradeDocument} from '../src/core/parser-upgrade.js';
import {defaultOdds,settleBet} from '../src/core/settlement.js';
import {sourceResults} from '../src/core/ledger-navigation.js';
const date='2026-10-05';
const rows5=['01,05,08,19,44','03,23,24,30,48','12,20,26,31,49'];
const pairs=['04-36 | 12-26','08-36 | 41-46','22-45 | 02-09','21-40 | 13-16','39-45 | 01-12','10-11 | 22-47','13-42 | 14-38','01-36｜11-15'];
const groups5=rows5.map(row=>row.split(',').map(Number));
const pairsGroups=pairs.flatMap(row=>row.split(/[|｜]/).map(part=>part.trim().split('-').map(Number)));
const doc=text=>({id:'postfix-groups',name:'测试',text,businessDate:date});
const parse=text=>parseDocument(text,doc(text));
const valid=text=>{const p=parse(text);assert.deepEqual(p.issues.filter(i=>i.severity!=='warning'),[],text);return p;};

test('编号三行后置五不中各200保留三组及原文，序号不作为选号',()=>{
 const body=rows5.map((row,i)=>(i+1)+'. '+row).join('\n')+'\n新奥五不中 各200';
 const text='甲：\n'+body+'\n共600',p=valid(text),b=p.bets[0];
 assert.equal(p.bets.length,1);assert.deepEqual([b.playType,b.mode,b.count,b.unitCents,b.totalCents,b.line,b.endLine],['not-hit','groups',3,20000,60000,2,5]);
 assert.deepEqual(b.groups,groups5);assert.equal(b.raw,body);assert.equal(b.player,'甲');assert.deepEqual(b.markets,['新']);assert.equal(b.continuation.kind,'groups');assert.equal(b.semantic.declaration.line,5);
 assert.deepEqual(reviewInput(doc(text)).items,[]);
 for(let line=2;line<=5;line++)assert.equal(sourceResults(p,line).bets[0].id,b.id);
 const item=reviewInput(doc(text),'all').items.find(i=>i.line===2);assert(item.spansLines);assert.throws(()=>validateCandidate({bets:[]},item,doc(text)),/单行/);
});

test('五不中中文单价一千和十不中按三行原始组计费，不形成合池复式',()=>{
 const p=valid(rows5.join('\n')+'\n新奥五不中 各一千\n共3000');assert.deepEqual(p.bets[0].groups,groups5);assert.equal(p.bets[0].totalCents,300000);
 const rows=['01 03 05 08 19 23 24 30 44 48','01 05 08 12 19 20 26 31 44 49','03 12 20 23 24 26 30 31 48 49'];
 const q=valid(rows.join('\n')+'\n新十不中各组1500\n共4500');assert.equal(q.bets[0].count,3);assert.equal(q.bets[0].totalCents,450000);assert.deepEqual(q.bets[0].groups,rows.map(r=>r.split(' ').map(Number)));
});

test('8行竖线各分两组，二中二16组各11及100分别176和1600',()=>{
 for(const [footer,unit,total] of [['新奥2中2各组各11',1100,17600],['新奥门二中二各组100',10000,160000]]){
  const text='甲：\n'+pairs.join('\n')+'\n'+footer+'\n共'+total/100,p=valid(text),b=p.bets[0];
  assert.equal(p.bets.length,1);assert.equal(b.count,16);assert.equal(b.unitCents,unit);assert.equal(b.totalCents,total);assert.deepEqual(b.groups,pairsGroups);assert.deepEqual(reviewInput(doc(text)).items,[]);
 }
});

test('原分组重复购买保留份数，跨组选号不能另组中奖，特码不当正码',()=>{
 const b=valid('04-36 | 04-36\n12-26 | 13-16\n新二中二各组11').bets[0];assert.equal(b.count,4);
 const odds=defaultOdds();odds.rates['linked-number-2-2'].rate='60';
 const settle=numbers=>settleBet(b,{market:'新',date,issue:'2026278',numbers},odds);
 assert.equal(settle([4,36,1,2,3,5,49]).winCount,2);assert.equal(settle([4,12,1,2,3,5,49]).winCount,0);assert.equal(settle([4,1,2,3,5,6,36]).winCount,0);
 const notHit=valid(rows5.join('\n')+'\n新五不中各200').bets[0];
 const miss=settleBet(notHit,{market:'新',date,issue:'2026278',numbers:[2,4,6,7,9,10,11]},defaultOdds());assert.equal(miss.winCount,3);
});

test('不跨空行玩家合计说明借价，不覆盖前文明确的市场或玩法',()=>{
 for(const boundary of ['','乙：','共600','谢谢']){
  const text='甲：\n'+rows5[0]+'\n'+boundary+'\n'+rows5.slice(1).join('\n')+'\n新五不中各200',p=parse(text);
  assert(!p.bets.some(b=>b.line===2&&b.endLine===6),boundary);assert(p.issues.some(i=>i.line===2),boundary);
 }
 for(const prefix of ['港\n','三中三\n']){
  const p=parse(prefix+rows5.join('\n')+'\n新五不中各200');assert(p.issues.some(i=>i.severity!=='warning'),prefix);assert.equal(summarize([p]).totalCents,0);
 }
});

test('错误组内重复、越界、长度、编号或空竖线项留待处理，不补组或猜价',()=>{
 for(const first of ['01,01,08,19,44','00,05,08,19,44','50,05,08,19,44','01,05,08,19','01,05,08,19,44,45']){
  const p=parse(first+'\n'+rows5[1]+'\n新五不中各200');assert(p.issues.some(i=>i.severity!=='warning'),first);assert.equal(summarize([p]).totalCents,0,first);
 }
 for(const text of ['1. '+rows5[0]+'\n3. '+rows5[1]+'\n新五不中各200','04-36 |\n12-26 | 13-16\n新二中二各11',rows5.join('\n')+'\n新五不中各号200',rows5.join('\n')+'\n新五不中各-200']){
  const p=parse(text);assert(p.issues.some(i=>i.severity!=='warning'),text);assert.equal(summarize([p]).totalCents,0,text);
 }
});

test('25码是数量声明而非25号，数量不符保留待处理，普通25号仍有效',()=>{
 const numbers=[2,4,8,10,12,14,16,20,22,24,26,27,28,31,32,34,36,38,39,40,41,43,44,46,48];
 const p=valid('25码'+numbers.join('，')+'各5');assert.deepEqual(p.bets[0].values,numbers);assert.equal(p.bets[0].totalCents,12500);assert(!p.bets[0].values.includes(25));
 const q=parse('24码'+numbers.join('，')+'各5');assert(q.issues.some(i=>i.code==='COUNT_MISMATCH'));assert.equal(summarize([q]).totalCents,0);
 assert.deepEqual(valid('25 02各5').bets[0].values,[25,2]);
});

test('复式4.5连是四连肖和五连肖，小数金额保留，重复连数待处理',()=>{
 for(const separator of ['.','、','/']){
  const p=valid('鼠牛虎兔龙复试4'+separator+'5连 各一百\n共600');assert.deepEqual(p.bets.map(b=>[b.playType,b.size,b.count,b.unitCents,b.totalCents]),[['linked-zodiac',4,5,10000,50000],['linked-zodiac',5,1,10000,10000]]);assert(!p.issues.some(i=>i.code==='DECIMAL_AMOUNT'));
 }
 const decimal=valid('鼠牛虎兔龙复试4.5连各0.5');assert.equal(summarize([decimal]).totalCents,300);assert(decimal.issues.some(i=>i.code==='DECIMAL_AMOUNT'&&i.severity==='warning'));
 for(const text of ['鼠牛虎兔龙复试4.4连各100','鼠牛虎兔龙复试4.13连各100']){const p=parse(text);assert(p.issues.some(i=>i.code==='PLAY_AMBIGUOUS'));assert.equal(summarize([p]).totalCents,0);}
});

test('平冒号缩写保留原发送人并待处理，明确平码恢复正常，已知实名平保持署名',()=>{
 const p=parse('甲：\n平：36、42各820');assert.equal(p.bets.length,0);assert.equal(p.issues[0].code,'PLAY_AMBIGUOUS');assert.equal(p.issues[0].player,'甲');
 const q=valid('甲：\n平码：36、42各820');assert.equal(q.bets[0].playType,'flat-number');assert.equal(q.bets[0].player,'甲');assert.equal(q.bets[0].totalCents,164000);
 assert.deepEqual(senderHeader('平：36各820','平'),{name:'平',body:'36各820'});
});

test('旧失败核验随版本失效，原文及历史结算保留',()=>{
 const text=rows5.join('\n')+'\n新五不中各200',d=doc(text);d.parserVersion='parser-20261204-1';d.settlements=[{id:'stored',payoutCents:12345}];d.assistance={...assistanceFor(d,[{line:1,source:rows5[0],status:'failed',required:true}]),version:'semantic-20261204-1'};
 const before=JSON.stringify(d),next=upgradeDocument(d);assert.equal(JSON.stringify(d),before);assert.equal(next.text,text);assert.deepEqual(next.settlements,d.settlements);assert.deepEqual(currentReviewItems(next),[]);assert.equal(summarize([parseDocument(next.text,next)]).totalCents,60000);
});

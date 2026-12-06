import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDocument,summarize} from '../src/core/parser.js';
import {ruleForDate} from '../src/core/rules.js';
import {defaultOdds,settleBet} from '../src/core/settlement.js';
import {reviewInput,validateCandidate,validateReply,assistanceFor,currentReviewItems,REVIEW_INSTRUCTIONS} from '../src/core/ai-review.js';
import {upgradeDocument} from '../src/core/parser-upgrade.js';
import {highlightText} from '../src/core/highlight.js';
const date='2026-11-24',pair='特串，龙串马鸡各5',fixed='二中二45拖龙蛇兔各组20米';
const doc=(text,businessDate=date)=>({id:'multi-zodiac',name:'测试',text,businessDate});
const parse=(text,businessDate=date)=>parseDocument(text,doc(text,businessDate));
const valid=(text,businessDate=date)=>{const p=parse(text,businessDate);assert.deepEqual(p.issues.filter(i=>i.severity!=='warning'),[],text);return p;};
const pairGroups=[3,15,27,39].flatMap(a=>[1,13,25,37,49,10,22,34,46].map(b=>[a,b]));
const fixedGroups=[3,15,27,39,2,14,26,38,4,16,28,40].map(n=>[45,n]);

test('两条原文分别36组特串180元及12组二中二240元，完整保留两侧和来源',()=>{
 const text=`小明：香港${pair}\n${fixed}`,p=valid(text);
 assert.equal(p.bets.length,2);assert.deepEqual(p.bets.map(b=>[b.playType,b.count,b.unitCents,b.totalCents]),[['special-pair',36,500,18000],['linked-number-2-2',12,2000,24000]]);
 assert.deepEqual(p.bets.map(b=>b.groups),[pairGroups,fixedGroups]);assert.equal(summarize([p]).totalCents,42000);
 assert(p.bets.every(b=>b.player==='小明'&&b.markets.join()==='港'&&b.basis==='每组'&&b.mode==='groups'));
 assert.deepEqual(p.bets.map(b=>[b.line,b.endLine,b.raw]),[[1,1,`小明：香港${pair}`],[2,2,fixed]]);
 assert.deepEqual(p.bets[0].zodiacCross.animals,['龙','马','鸡']);assert.deepEqual(p.bets[1].drag.animals,['龙','蛇','兔']);
 assert.deepEqual(reviewInput(doc(text)).items,[]);
 for(const source of [pair,fixed])assert.equal(highlightText(source).map(t=>t.text).join(''),source);
});

test('支持串拖对打、括号分隔、中文全角金额、后置玩法、标题与单价续行',()=>{
 for(const text of [pair,'特碰龙对打（马、鸡）每组五元','特串 龙肖拖马肖/鸡肖：各组５米','特串\n龙串马鸡\n每组5','龙串马鸡一组五特串','特串龙串【马 鸡】各5']){
  const b=valid(text).bets[0];assert.deepEqual(b.groups,pairGroups,text);assert.equal(b.totalCents,18000,text);
 }
 for(const text of [fixed,'二连４５号串（龙、蛇、兔）一组二十元','二中二45对打龙/蛇/兔每组20','二中二\n45拖龙蛇兔\n各组20米','45拖龙蛇兔二中二各20']){
  const b=valid(text).bets[0];assert.deepEqual(b.groups,fixedGroups,text);assert.equal(b.totalCents,24000,text);
 }
 const previous=valid('龙串蛇一组五十特串').bets[0];assert.equal(previous.count,16);assert.equal(previous.totalCents,80000);
 const continued=valid('香港特串\n龙串马鸡\n各5').bets[0];assert.equal(continued.line,2);assert.equal(continued.endLine,3);assert.deepEqual(continued.markets,['港']);
 const both=valid('两边'+pair).bets[0];assert.deepEqual(both.markets,['新','旧']);assert.equal(both.totalCents,36000);
});

test('农历生肖切年按真实号码展开，多个固定号码及自身排除不形成重复组',()=>{
 for(const day of ['2026-02-16','2026-02-17','2027-02-06','2029-04-01']){
  const z=ruleForDate(day).zodiac;
  const a=valid(pair,day).bets[0],expected=z.龙.flatMap(n=>[...z.马,...z.鸡].map(m=>[n,m]));
  assert.deepEqual(a.groups,expected);assert.equal(a.totalCents,expected.length*500);
  const b=valid(fixed,day).bets[0],numbers=[...z.龙,...z.蛇,...z.兔].filter(n=>n!==45);
  assert.deepEqual(b.groups,numbers.map(n=>[45,n]));assert.equal(b.totalCents,numbers.length*2000);
 }
 const own=valid('二中二03拖龙蛇兔各组20').bets[0];assert.equal(own.count,11);assert.deepEqual(own.drag.excluded,[3]);assert(own.groups.every(g=>g[0]!==g[1]));
 const many=valid('二中二45.46拖龙蛇兔各组20').bets[0];assert.equal(many.count,24);assert.deepEqual(many.groups,[45,46].flatMap(a=>fixedGroups.map(g=>[a,g[1]])));
});

test('重复生肖、同侧重复号码、多连接词、括号错误及计费冲突仍待处理',()=>{
 for(const text of ['特串龙串马马各5','特串龙串龙鸡各5','特串龙马串鸡各5','特串龙串马串鸡各5','特串复式龙串马鸡各5','特串龙串（马鸡各5','特串龙串马鸡每肖5','特串龙串马鸡每号5','特串龙串马鸡',
  '二中二45拖龙龙兔各20','二中二45.45拖龙蛇兔各20','二中二03.15拖龙蛇兔各20','二中二00拖龙蛇兔各20','二中二50拖龙蛇兔各20','二中二045拖龙蛇兔各20','二中二45拖龙拖蛇兔各20','二中二45拖（龙蛇兔各20','二中二45拖龙蛇兔各肖20','二中二45拖龙蛇兔每号20','二中二45拖龙蛇兔','三中三45拖龙蛇兔各20']){
  const p=parse(text);assert(p.issues.some(i=>i.severity!=='warning'),text);assert.equal(summarize([p]).totalCents,0,text);
 }
});

test('特串只赔跨侧一正一特，二中二只赔含固定45的两个正码',()=>{
 const [a,b]=valid(pair+'\n'+fixed).bets,odds=defaultOdds();odds.rates['special-pair'].rate='120';odds.rates['linked-number-2-2'].rate='60';
 const draw=numbers=>({market:'新',date,issue:'2026328',numbers});
 const payout=(bet,numbers)=>settleBet(bet,draw(numbers),odds);
 const normal=payout(a,[3,15,1,13,10,2,25]);assert.equal(normal.winCount,2);assert.equal(normal.payoutCents,120000);
 assert.equal(payout(a,[1,13,10,3,15,2,27]).winCount,3);
 assert.equal(payout(a,[1,13,25,37,10,22,49]).winCount,0);
 assert.equal(payout(a,[3,15,1,13,10,2,45]).winCount,0);
 const linked=payout(b,[45,3,2,4,15,16,27]);assert.equal(linked.winCount,5);assert.equal(linked.payoutCents,600000);assert.equal(linked.winningStakeCents,10000);
 assert.equal(payout(b,[3,2,4,15,16,1,45]).winCount,0);
 assert.equal(payout(b,[3,2,4,15,16,1,27]).winCount,0);
 const explicitPair=valid('特串45拖龙蛇兔各组20').bets[0];assert.deepEqual(explicitPair.groups,fixedGroups);assert.equal(payout(explicitPair,[3,2,4,15,16,1,45]).winCount,5);
});

test('AI核验保留两侧分组及原单价，不得改成复式、删除生肖或替换玩法',()=>{
 for(const [text,selection,play,amount,groups] of [[pair,'龙串马鸡','特串','5',pairGroups],[fixed,'45拖龙蛇兔','二中二','20',fixedGroups]]){
  const d=doc(text),item=reviewInput(d,'all').items[0],bet={markets:['新'],play,selection,basis:'每组',amount,evidence:{market:'',play,selection,amount}};
  assert.deepEqual(validateCandidate({bets:[bet]},item,d).bets[0].groups,groups);
  assert.equal(validateReply({items:[{line:1,candidates:[{bets:[bet]}]}]},[item],d)[0].status,'agree');
  for(const change of [{selection:selection.replace('串','').replace('拖','')},{selection:selection.slice(0,-1)},{amount:'100'},{play:play==='特串'?'二中二':'特串'}])assert.throws(()=>validateCandidate({bets:[{...bet,...change}]},item,d),text+JSON.stringify(change));
 }
 assert.match(REVIEW_INSTRUCTIONS,/R69/);assert.match(REVIEW_INSTRUCTIONS,/R70/);assert.match(REVIEW_INSTRUCTIONS,/投注金额允许最多两位小数/);
});

test('旧失败核验随升级失效，原文和已存结算不变，小数仍仅弱提示',()=>{
 for(const text of [pair,fixed]){
  const d=doc(text);d.parserVersion='parser-20261124-2';d.settlements=[{id:'past',payoutCents:12345}];
  d.assistance={...assistanceFor(d,[{line:1,source:text,status:'failed',required:true}]),version:'semantic-20261124-2'};
  const before=JSON.stringify(d),next=upgradeDocument(d),p=parseDocument(next.text,next);
  assert.equal(next.text,text);assert.deepEqual(next.settlements,d.settlements);assert.equal(JSON.stringify(d),before);assert.deepEqual(p.issues,[]);assert.deepEqual(currentReviewItems(next),[]);
 }
 const fractional=valid('特串龙串马鸡各2.5');assert.equal(fractional.bets[0].totalCents,9000);assert.equal(fractional.issues[0].severity,'warning');assert.deepEqual(reviewInput(doc('特串龙串马鸡各2.5')).items,[]);
});

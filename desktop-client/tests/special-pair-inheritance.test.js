import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDocument} from '../src/core/parser.js';
import {ruleForDate} from '../src/core/rules.js';
import {defaultOdds,settleBet} from '../src/core/settlement.js';
import {reviewInput,validateCandidate,assistanceFor,currentReviewItems} from '../src/core/ai-review.js';
import {upgradeDocument} from '../src/core/parser-upgrade.js';
const date='2026-11-27';
const parse=text=>parseDocument(text,{id:'inheritance',businessDate:date});
const z=ruleForDate(date).zodiac;
const cross=(a,b)=>z[a].flatMap(n=>z[b].map(m=>[n,m]));

test('用户原文第二行继承特串，两个操作独立交叉并保留证据',()=>{
 const text='特串：马串兔每组5元\n猪串蛇，狗串猪每组5元',p=parse(text);
 assert.deepEqual(p.issues,[]);assert.equal(p.bets.length,2);
 assert.deepEqual(p.bets.map(b=>[b.playType,b.count,b.unitCents,b.totalCents]),[['special-pair',20,500,10000],['special-pair',32,500,16000]]);
 assert.deepEqual(p.bets[1].groups,[...cross('猪','蛇'),...cross('狗','猪')]);assert.equal(p.bets[1].semantic.inherited,true);assert.equal(p.bets[1].semantic.declaration.line,1);
 assert.equal(p.bets[1].raw,text.split('\n')[1]);
 const bet=p.bets[1],odds=defaultOdds(),draw=numbers=>({market:'新',date,issue:'2026331',numbers});
 assert.equal(settleBet(bet,draw([8,2,9,1,3,4,5]),odds).winCount,0);
 assert.equal(settleBet(bet,draw([8,9,1,3,4,5,2]),odds).winCount,1);
});

test('继承跨多个续行，中文金额、号码互串及单价续行兼容',()=>{
 for(const text of ['特串：马串兔每组5元\n猪串蛇每组5元\n狗串猪每组5元','特串\n马串兔各五元\n猪串蛇，狗串猪\n每组五元']){
  const p=parse(text);assert.deepEqual(p.issues,[]);assert(p.bets.every(b=>b.playType==='special-pair'));assert.equal(p.bets.reduce((s,b)=>s+b.totalCents,0),26000);
 }
 const p=parse('龙串蛇一组五十特串\n03串08每组5');assert.deepEqual(p.issues,[]);assert.equal(p.bets[1].playType,'special-pair');assert.deepEqual(p.bets[1].groups,[[3,8]]);
});

test('明确新玩法覆盖，空行及玩家市场边界继续重置；无特串上下文仍默认二中二',()=>{
 for(const play of ['二中二','二连']){
  const p=parse(`特串马串兔各5\n${play}猪串蛇各5\n狗串猪各5`);assert.deepEqual(p.issues,[]);assert.deepEqual(p.bets.map(b=>b.playType),['special-pair','linked-number-2-2','linked-number-2-2']);
 }
 for(const text of ['特串马串兔各5\n\n猪串蛇各5','小明：特串马串兔各5\n小王：猪串蛇各5','特串马串兔各5\n香港猪串蛇各5','猪串蛇，狗串猪每组5元']){
  const p=parse(text);assert.deepEqual(p.issues,[]);assert.equal(p.bets.at(-1).playType,'linked-number-2-2',text);
 }
});

test('分项重复购买不合并，整数无小数提示，小数依然只弱提示，错误分项不能漏计',()=>{
 const p=parse('特串马串兔各5\n猪串蛇，猪串蛇各5');assert.deepEqual(p.issues,[]);assert.equal(p.bets[1].count,32);
 assert.deepEqual(p.bets[1].groups,[...cross('猪','蛇'),...cross('猪','蛇')]);
 const decimal=parse('特串马串兔各5\n猪串蛇，狗串猪各2.5');assert.equal(decimal.bets[1].totalCents,8000);assert(decimal.issues.every(i=>i.severity==='warning'));
 for(const line of ['猪串蛇，狗串猪','猪串蛇，狗串猪各肖5','猪串蛇，狗串狗各5','猪串蛇，狗串猪串兔各5']){
  const p=parse('特串马串兔各5\n'+line);assert(p.issues.some(i=>i.severity!=='warning'),line);
 }
});

test('AI不能把继承特串改成二中二，升级使旧核验失效并保留历史快照',()=>{
 const text='特串：马串兔每组5元\n猪串蛇，狗串猪每组5元',doc={id:'inheritance',text,businessDate:date};
 const item=reviewInput(doc,'all').items.find(i=>i.line===2);
 const bet={markets:['新'],play:'特串',selection:'猪串蛇，狗串猪',basis:'每组',amount:'5',evidence:{market:'',play:'',selection:'猪串蛇，狗串猪',amount:'5'}};
 assert.equal(validateCandidate({bets:[bet]},item,doc).bets[0].playType,'special-pair');
 assert.throws(()=>validateCandidate({bets:[{...bet,play:'二中二'}]},item,doc));
 const single={...doc,text:'特串马串兔每组5元\n猪串蛇每组5元'},singleItem=reviewInput(single,'all').items.find(i=>i.line===2);
 assert.throws(()=>validateCandidate({bets:[{...bet,play:'二中二',selection:'猪串蛇',evidence:{...bet.evidence,selection:'猪串蛇'}}]},singleItem,single));
 const old={...doc,parserVersion:'parser-20261124-3',settlements:[{id:'past',payoutCents:12345}],assistance:{...assistanceFor(doc,[{line:2,source:text.split('\n')[1],status:'failed',required:true}]),version:'semantic-20261124-3'}};
 const next=upgradeDocument(old);assert.equal(next.text,text);assert.deepEqual(next.settlements,old.settlements);assert.deepEqual(currentReviewItems(next),[]);assert(parse(next.text).bets.every(b=>b.playType==='special-pair'));
});

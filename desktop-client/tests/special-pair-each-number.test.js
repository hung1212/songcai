import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDocument,summarize} from '../src/core/parser.js';
import {ruleForDate} from '../src/core/rules.js';
import {defaultOdds,settleBet} from '../src/core/settlement.js';
import {reviewInput,validateCandidate,validateReply,assistanceFor,currentReviewItems,REVIEW_INSTRUCTIONS} from '../src/core/ai-review.js';
import {upgradeDocument} from '../src/core/parser-upgrade.js';
import {highlightText} from '../src/core/highlight.js';
const source='特串：鸡串猪猴每个数5元',date='2026-12-03';
const doc=(text=source,businessDate=date)=>({id:'pair-each-number',text,businessDate});
const parse=(text=source,day=date)=>parseDocument(text,doc(text,day));
const valid=(text=source,day=date)=>{const p=parse(text,day);assert.deepEqual(p.issues.filter(i=>i.severity!=='warning'),[],text);return p;};
const expected=day=>{const z=ruleForDate(day).zodiac;return z.鸡.flatMap(a=>[...z.猪,...z.猴].map(b=>[a,b]));};

test('截图每个数5元等同每组5元，32组160元且保留原文依据',()=>{
 const p=valid(),b=p.bets[0];assert.equal(p.bets.length,1);
 assert.deepEqual([b.playType,b.basis,b.mode,b.count,b.unitCents,b.totalCents],['special-pair','每组','groups',32,500,16000]);
 assert.deepEqual(b.groups,expected(date));assert.equal(b.raw,source);assert.equal(summarize([p]).totalCents,16000);
 const proof=b.semantic.evidence.find(e=>e.ruleId==='R72');assert.equal(proof.quote,'每个数');assert.equal(proof.basis,'每组');assert.equal(source.slice(proof.start,proof.end),proof.quote);assert.equal(proof.source,'original');
 const named=valid('预备号：\n'+source);assert.equal(named.bets[0].player,'预备号');assert.equal(named.bets[0].totalCents,16000);
 assert.deepEqual(reviewInput(doc()).items,[]);
 const tokens=highlightText(source);assert.equal(tokens.map(t=>t.text).join(''),source);assert.equal(tokens.filter(t=>t.kind==='amount').map(t=>t.text).join(''),'5');
});

test('别名后置玩法、中文全角金额及串拖对打都按同一两侧配对',()=>{
 for(const text of [source,'特碰鸡拖猪猴每个数五元','鸡串猪猴每个数5元特串','特串鸡对打（猪、猴）每个数５米','特串鸡串猪猴每个数伍元']){const b=valid(text).bets[0];assert.deepEqual(b.groups,expected(date),text);assert.equal(b.unitCents,500,text);}
});

test('标题与行内特串继承、单价续行和共享单价分项保持正确玩法和重复份数',()=>{
 for(const text of ['特串\n鸡串猪猴每个数5元','特串鸡串兔每组5元\n鸡串猪猴每个数5元','特串\n鸡串猪猴\n每个数5元']){const p=valid(text),b=p.bets.at(-1);assert.equal(b.playType,'special-pair');assert.deepEqual(b.groups,expected(date));assert.equal(b.totalCents,16000);}
 const b=valid('特串鸡串猪，鸡串猴每个数5元').bets[0];assert.deepEqual([...b.groups].sort(),[...expected(date)].sort());assert.equal(b.totalCents,16000);
 const repeated=valid('特串鸡串猪，鸡串猪每个数5元').bets[0];assert.equal(repeated.count,32);assert.deepEqual(repeated.groups.slice(0,16),repeated.groups.slice(16));
});

test('逐号写法与明确冲突不改变，无特串上下文仍按二中二',()=>{
 for(const text of ['鸡猪猴每个数5元','特码鸡猪猴每个数5元','包鸡每个数5元']){const b=valid(text).bets[0];assert.equal(b.playType,'special-number');assert.equal(b.basis,'每号');assert.equal(b.totalCents,text.startsWith('包')?2000:6000);}
 assert.equal(valid('鸡串猪猴每个数5元').bets[0].playType,'linked-number-2-2');
 for(const text of ['特串鸡串猪猴每号5元','特串鸡串猪猴每个号码5元','特串鸡串猪猴每肖5元','二中二鸡串猪猴每个数5元']){const p=parse(text);assert(p.issues.some(i=>i.severity!=='warning'),text);assert.equal(summarize([p]).totalCents,0,text);}
});

test('生肖跨农历年按真实号码展开，小数只弱提示，不造金额和分组',()=>{
 for(const day of ['2026-02-16','2026-02-17','2027-02-06','2028-03-01']){const b=valid(source,day).bets[0];assert.deepEqual(b.groups,expected(day));assert.equal(b.totalCents,expected(day).length*500);}
 const p=valid(source.replace('5元','2.5元'));assert.equal(p.bets[0].totalCents,8000);assert(p.issues.some(i=>i.code==='DECIMAL_AMOUNT'&&i.severity==='warning'));assert.deepEqual(reviewInput(doc(source.replace('5元','2.5元'))).items,[]);
 for(const text of ['特串鸡串猪猴每个数','特串鸡串猪猴每个数-5元','特串鸡串猪猴每个数5.123元','特串鸡串猪猴每个数0元','特串鸡串猪猪每个数5元','特串鸡串鸡猴每个数5元','特串鸡串猪串猴每个数5元']){const p=parse(text);assert(p.issues.some(i=>i.severity!=='warning'),text);assert.equal(summarize([p]).totalCents,0,text);}
});

test('特串沿用一正一特赔率，跨侧两个正码不中奖',()=>{
 const b=valid().bets[0],odds=defaultOdds();odds.rates['special-pair'].rate='120';
 const settle=numbers=>settleBet(b,{market:'新',date,issue:'2026337',numbers},odds);
 const won=settle([10,22,1,2,3,4,8]);assert.equal(won.winCount,2);assert.equal(won.payoutCents,120000);assert.equal(won.winningStakeCents,1000);
 assert.equal(settle([8,11,1,2,3,4,10]).winCount,2);assert.equal(settle([10,8,22,11,1,2,49]).winCount,0);
});

test('AI必须保留特串每组5元和两侧，完整金额依据也可引用每个数5元',()=>{
 const d=doc(),item=reviewInput(d,'all').items[0],bet={markets:['新'],play:'特串',selection:'鸡串猪猴',basis:'每组',amount:'5',evidence:{market:'',play:'特串',selection:'鸡串猪猴',amount:'5'}};
 for(const amount of ['5','每个数5元']){const candidate={bets:[{...bet,evidence:{...bet.evidence,amount}}]};assert.deepEqual(validateCandidate(candidate,item,d).bets[0].groups,expected(date));assert.equal(validateReply({items:[{line:1,candidates:[candidate]}]},[item],d)[0].status,'agree');}
 for(const change of [{play:'二中二'},{play:'特码',basis:'每号'},{amount:'160'},{selection:'鸡猪猴'}])assert.throws(()=>validateCandidate({bets:[{...bet,...change}]},item,d));
 assert.match(REVIEW_INSTRUCTIONS,/R72/);
});

test('旧单位冲突核验升级失效，保留原文及历史结算快照',()=>{
 const d=doc();d.parserVersion='parser-20261127-1';d.settlements=[{id:'saved',payoutCents:12345}];d.assistance={...assistanceFor(d,[{line:1,source,status:'failed',required:true}]),version:'semantic-20261127-1'};
 const before=JSON.stringify(d),next=upgradeDocument(d);assert.equal(JSON.stringify(d),before);assert.equal(next.text,source);assert.deepEqual(next.settlements,d.settlements);assert.deepEqual(currentReviewItems(next),[]);assert.equal(parseDocument(next.text,next).bets[0].totalCents,16000);
});

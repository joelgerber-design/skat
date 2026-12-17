import assert from 'node:assert/strict';
import { baseValue, computeRound, settle, limitFor } from '../logic.js';
assert.equal(limitFor(new Date(2026,11,12,23,55)), 513);
assert.equal(limitFor(new Date(2026,11,13,0,1)), 514);
assert.equal(baseValue({kind:'spiel',type:'kreuz',spitzen:1}), 24);
assert.equal(baseValue({kind:'spiel',type:'grand',spitzen:2,hand:true}), 96);
assert.equal(baseValue({kind:'spiel',type:'herz',spitzen:1,schneider:true}), 30);
assert.equal(baseValue({kind:'spiel',type:'pik',spitzen:1,schwarz:true}), 44); // schwarz -> schneider
assert.equal(baseValue({kind:'spiel',type:'grand',spitzen:4,ouvert:true}), 24*(4+1+1+1+1+1+1+1));
assert.equal(baseValue({kind:'spiel',type:'null',hand:true,ouvert:true}), 59);
const round = {seats:['inho','Piede','JoJo','Joël'], absent:null, firstDealer:'inho', limit:514};
let id=0; const G=(o)=>({id:++id,...o});
const games=[
  G({kind:'spiel',declarer:'Piede',type:'kreuz',spitzen:1,won:true}), // dealer inho; JoJo,Joël +24
  G({kind:'spiel',declarer:'JoJo',type:'herz',spitzen:2,won:false}), // dealer Piede; JoJo +60
  G({kind:'spiel',declarer:'Joël',type:'grand',spitzen:1,hand:true,won:true}), // dealer JoJo -> bock 4, ramsch 4
  G({kind:'spiel',declarer:'inho',type:'karo',spitzen:1,won:true}), // dealer Joël, bock: Piede,JoJo +36
];
let r=computeRound(round,games);
assert.deepEqual(r.totals,{inho:72,Piede:72+36,JoJo:24+60+36,'Joël':24});
assert.equal(r.rows[3].mode,'bock'); assert.equal(r.next.mode,'bock'); assert.equal(r.next.remaining,3);
assert.equal(r.next.dealer,'inho');
for (let i=0;i<3;i++) games.push(G({kind:'spiel',declarer:'inho',type:'karo',spitzen:1,won:true}));
r=computeRound(round,games); assert.equal(r.next.mode,'ramsch'); assert.equal(r.next.remaining,4);
games.push(G({kind:'ramsch',loser:'Piede',augen:70,jungfrau:true}));
r=computeRound(round,games); assert.equal(r.rows.at(-1).deltas.Piede,140);
// Kontra lost -> new bock queued
games.push(G({kind:'ramsch',durchmarsch:'Joël'}));
r=computeRound(round,games);
const dm=r.rows.at(-1); assert.ok(!('Joël' in dm.deltas)); assert.equal(Object.keys(dm.deltas).length,2);
// over limit
games.push(G({kind:'spiel',declarer:'Piede',type:'grand',spitzen:4,won:false,hand:true,schneider:true}));
r=computeRound(round,games); assert.deepEqual(r.over.losers,['Piede']);
// 3 players + settle
const r3={...round,absent:'Joël'};
const pay=settle(r3,{inho:300,Piede:300,JoJo:900},['JoJo']);
assert.deepEqual(pay,{inho:300,Piede:300,JoJo:1200,'Joël':500});
// 3 players: dealer plays, opponents get points
r=computeRound(r3,[G({kind:'spiel',declarer:'inho',type:'pik',spitzen:1,won:true,kontra:true})]);
assert.deepEqual(r.rows[0].deltas,{Piede:44,JoJo:44}); assert.equal(r.next.mode,'bock'); assert.equal(r.next.remaining,3);
console.log('alle Tests ok');
{
  const rr = computeRound({seats:['inho','Piede','JoJo','Joël'],absent:null,firstDealer:'inho',limit:514},[]);
  assert.deepEqual(rr.next.roles,{geben:'inho',hoeren:'Piede',sagen:'JoJo',weitersagen:'Joël'});
  const r3 = computeRound({seats:['inho','Piede','JoJo','Joël'],absent:'Piede',firstDealer:'Joël',limit:514},[]);
  assert.deepEqual(r3.next.roles,{geben:'Joël',hoeren:'inho',sagen:'JoJo',weitersagen:'Joël'});
  console.log('Rollen ok');
}
{
  const { lossGamesOf, standings } = await import('../logic.js');
  assert.deepEqual(lossGamesOf([{kind:'spiel',declarer:'inho',won:false},{kind:'spiel',declarer:'inho',won:true},{kind:'ramsch',loser:'inho'},{kind:'spiel',declarer:'JoJo',won:false,deleted:true}]),{inho:1});
  const now = new Date(2026,11,13).getTime();
  const st = standings({ now, rounds:[
    {startedAt:new Date(2026,5,1).getTime(),status:'finished',payments:{inho:300,Piede:300,JoJo:1200,'Joël':300},losers:['JoJo'],lossGames:{JoJo:2}},
    {startedAt:new Date(2025,5,1).getTime(),status:'finished',payments:{inho:999},losers:['inho']},
  ], schott:[{player:'Piede',status:'confirmed',createdAt:now},{player:'Piede',status:'pending',createdAt:now}], liveLoss:{inho:1},
    season:{startedAt:new Date(2026,0,1).getTime(),opening:{'Joël':{points:1000,lossCount:1,schott:1}}} });
  assert.equal(st.JoJo.points,1200); assert.equal(st.JoJo.lost,1); assert.equal(st.JoJo.lossCents,100);
  assert.equal(st.inho.points,300); assert.equal(st.inho.lossCount,1);
  assert.equal(st.Piede.schottCents,1200);
  assert.equal(st['Joël'].points,1300); assert.equal(st['Joël'].schottCount,1);
  console.log('Rangliste ok');
}
{
  const round={seats:['inho','Piede','JoJo','Joël'],absent:null,firstDealer:'inho',limit:514};
  const r=computeRound(round,[{id:1,kind:'ramsch',eingepasst:true,loser:'Piede',augen:60}]);
  assert.equal(r.next.dealer,'inho'); assert.equal(r.totals.Piede,60); assert.equal(r.next.mode,'normal');
  const h=computeRound(round,[{id:1,kind:'spiel',declarer:'Piede',type:'kreuz',spitzen:1,won:false,kontra:true,re:true,hirsch:true}]);
  assert.equal(h.totals.Piede,24*8*2);
  assert.equal(baseValue({type:'null',ouvert:true}),46);
  console.log('Eingepasst/Hirsch ok');
}
{
  const { settle, jungfrauenOf } = await import('../logic.js');
  const round={seats:['inho','Piede','JoJo','Joël'],absent:null};
  const t={inho:0,Piede:200,JoJo:520,'Joël':100};
  assert.deepEqual(jungfrauenOf(round,t),['inho']);
  assert.deepEqual(settle(round,t,['JoJo']),{inho:0,Piede:400,JoJo:1640,'Joël':200});
  console.log('Jungfrau ok');
}

{ // Shot-Abstimmung
  const { schottDecision: D } = await import('../logic.js');
  const four = ['inho', 'Piede', 'JoJo', 'Joël'];
  const eq = (a, b, m) => { if (a !== b) throw new Error(`${m}: ${a} != ${b}`); };
  // Betroffener: Piede (0,8)
  eq(D(four, { inho: true }, 'Piede'), 'pending', '1 von 4');
  eq(D(four, { inho: true, JoJo: true }, 'Piede'), 'confirmed', '2 andere dafür = 2 > 1,9');
  eq(D(four, { inho: true, JoJo: false, Joël: false }, 'Piede'), 'confirmed'.replace('confirmed', 'rejected'), '2 andere dagegen');
  eq(D(four, { inho: true, JoJo: false, Piede: false }, 'Piede'), 'pending', '1 : 1,8 wartet');
  eq(D(four, { inho: true, Joël: true, JoJo: false, Piede: false }, 'Piede'), 'confirmed', '2:2 Betroffener zahlt');
  const three = ['inho', 'Piede', 'JoJo'];
  eq(D(three, { inho: true, JoJo: true }, 'Piede'), 'confirmed', '2 von 3');
  eq(D(three, { inho: true, Piede: false }, 'Piede'), 'pending', '1:0,8 wartet');
  eq(D(three, { inho: true, Piede: false, JoJo: false }, 'Piede'), 'rejected', '1:1,8');
  eq(D(four, { inho: true, JoJo: true, Joël: false, Piede: false }, 'Gast'), 'rejected', 'Gleichstand ohne Betroffenen');
  console.log('Shot-Abstimmung ok');
}

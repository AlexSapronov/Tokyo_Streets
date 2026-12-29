// Paired policies, with real payouts, repairs and save round trips.
// Run the same file against a baseline checkout with --root PATH.
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const arg=process.argv.indexOf('--root'),root=arg<0?'.':process.argv[arg+1];
const [engine,data,storage,progress,garage,balance,workshop]=await Promise.all(
 ['engine','data','storage','progress','garage','balance','workshop'].map(name=>import(pathToFileURL(resolve(root,'src',name+'.js')))));
const seeds=Array.from({length:10},(_,i)=>i);
function play(cfg,event,weather,seed,level,policy,pit=0){
 let race=engine.createRace({...cfg,routeVersion:3},weather,event,'run-'+seed,seed,level);
 while(!race.finished){
  let card='balanced',line='neutral';
  const sector=data.sectorAt(race.index,race.weather,event,3);
  if(policy==='intermediate'){
   const choice=race.player.focus<50?'breathe':sector.type==='corner'?'attack':'balanced';
   if(!engine.disabledReason(data.CARDS.find(c=>c.id===choice),sector,race.player,race.config))card=choice;
  }
  if(policy==='planner'){
   const future=engine.futureSectors(race);
   const plan=engine.chooseAI(race.config,race.player,sector,race.player.time-race.opponent.time,future);
   card=plan.card.id;line=engine.chooseRacingLine(race.config,race.player,sector,plan.card,future[0]).card.lineId||line;
  }
  if(pit&&race.index===pit)race.grid.requestPit=true;
  race=engine.resolveSector(race,card,line);
 }
 return race;
}
const campaigns=[],pits=[];
for(const weather of ['mixed','rain'])for(const level of ['easy','equal','hard'])for(const policy of ['novice','intermediate','planner']){
 let c=storage.newCareer(),wins=0,masters=0,service=0,seconds=0,first=null,closeLosses=0;
 const initial=c.money;
 for(const seed of seeds){
  if(balance.admissionReason(c,'haruna'))throw Error('blocked start');
  const race=play(engine.configuration('ae86','ren',[],c.condition.ae86,{},null,c.wear.ae86),'haruna',weather,seed,level,policy);
  race.rewardScale=balance.payoutScale(c,race.eventId);
  const result=engine.raceOutcome(race);
  wins+=Number(result.won);
  if(!result.won&&!race.player.dnf&&race.player.time<=race.opponent.time*1.01)closeLosses++;
  masters+=Number(progress.awardRace(storage.newCareer(),race).career.journey.routes.haruna===3);
  c=progress.awardRace(c,race).career;
  service+=garage.serviceCost(c);
  c=storage.validateSave(garage.serviceCar(c));
  seconds+=race.history.reduce((sum,row)=>sum+Math.max(.35,row.playerTime/4)+4,0);
  if(!first&&!workshop.partAccessReason(c,'streetTires')&&c.money>=data.PARTS.find(p=>p.id==='streetTires').price){
   garage.togglePart(c,'streetTires'); // confirm affordability without changing subsequent pairs
   first={race:seed+1,seconds:Math.round(seconds)};
  }
 }
 const net=c.money-initial;
 campaigns.push({weather,level,policy,wins,masters,closeLosses,net,perRace:Math.round(net/seeds.length),perMinute:Math.round(net*60/seconds),service:Math.round(service/seeds.length),first});
}
for(const tires of [100,50,12])for(const pit of [0,10,20]){
 let seconds=0,position=0,bill=0,remaining=0,dnf=0;
 for(const seed of seeds){
  const cfg=engine.configuration('evo','ren',[],100,{},null,{stockTires:tires});
  const r=play(cfg,'tsukuba-grid','dry',seed,null,'novice',pit);
  seconds+=r.player.time;position+=engine.raceOutcome(r).position;bill+=r.grid.pitBill;
  remaining+=r.player.tires;dnf+=Number(!!r.player.dnf);
 }
 const mean=n=>+(n/seeds.length).toFixed(2);
 pits.push({tires,pit,seconds:mean(seconds),position:mean(position),bill:mean(bill),remaining:mean(remaining),dnf});
}
const poor=storage.newCareer();poor.money=0;poor.condition.ae86=35;poor.wear.ae86.stockTires=5;
let recovered=garage.recoveryService(poor);
const debt=recovered.repairDebt;
for(const seed of seeds){
 if(balance.admissionReason(recovered,'haruna'))throw Error('recovery blocked');
 const r=play(engine.configuration('ae86','ren',[],recovered.condition.ae86,{},null,recovered.wear.ae86),'haruna','mixed',seed,'hard','novice');
 r.rewardScale=balance.payoutScale(recovered,r.eventId);
 recovered=storage.validateSave(progress.awardRace(recovered,r).career);
}
console.log(JSON.stringify({seeds,campaigns,pits,recovery:{debt,remaining:recovered.repairDebt,money:recovered.money,wins:recovered.wins,starts:seeds.length}},null,2));

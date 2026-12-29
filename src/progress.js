import {gridReplay,GRID_REWARD,PIT_SECONDS} from './grid-race.js';
import {settlePlayer,trainingKey} from './player.js';
import {settleChallenge} from './rivals.js';
import {settleJourney} from './journey.js';
import {settleWear} from './wear.js';
import {stockEngineId} from './engine-data.js';
import {earnedStreet} from './workshop.js';
import {settleCup} from './championship.js';
import {setupKey} from './setup.js';
import {teamAfterRace} from './team.js';
import {getEvent} from './data.js';
import {raceOutcome} from './engine.js';

export const MODEL_VERSION = 8;
export function recordKey(config, eventId, weather) {
 if(getEvent(eventId).grid){config={...config,routeVersion:3,rivalLevel:undefined};weather='dry';}
  // Condition is shown alongside the record rather than fragmenting each service
  // interval into a leaderboard with no opportunity to race one's own ghost.
  return [getEvent(eventId).mode==='drift'?'drift-4':getEvent(eventId).mode==='drag'?'drag-4':MODEL_VERSION, eventId, weather, config.car.id, config.pilot.id,
    ([...config.parts].sort().join(',') || 'stock')+(setupKey(config.setup)?';setup='+setupKey(config.setup):'')+(config.engineId&&config.engineId!==stockEngineId(config.car.id)?';engine='+config.engineId:'')+(trainingKey(config)?';skills='+trainingKey(config):'')+(config.challengeId?';challenge='+config.challengeId:'')+(config.rivalLevel&&['duel','drag'].includes(getEvent(eventId).mode)?';rival='+config.rivalLevel:'')+(config.rivalLevel==='easy'&&getEvent(eventId).mode==='duel'?';opponent=learning-1':'')+(config.routeVersion>=2?';route='+config.routeVersion:'')].join('|');
}
export function unlocked(event, career) {
  return (career.official||0) >= (event.unlockOfficial||0) && earnedStreet(career) >= event.unlockStreet && career.races >= event.unlockRaces;
}
export function unlockText(event) {
  return [event.unlockOfficial?`Official Rep ${event.unlockOfficial}`:'',event.unlockStreet ? `Street Cred ${event.unlockStreet}` : '',event.unlockRaces ? `${event.unlockRaces} завершённых заезда` : ''].filter(Boolean).join(' и ') || 'Доступно';
}
export function bestFor(career, config, eventId, weather) {
  const key=recordKey(config,eventId,weather);
  return career.bests.find(best => best.key === key) || null;
}
export function raceRecord(race) {
  return {...(race.grid?{grid:gridReplay(race)}:{}),...(race.routeVersion?{routeVersion:race.routeVersion}:{}),key: recordKey(race.config, race.eventId, race.weather),...(trainingKey(race.config)?{training:{...race.config.training}}:{}),...(race.config.challengeId?{challengeId:race.config.challengeId}:{}),...(race.rivalLevel?{rivalLevel:race.rivalLevel}:{}),...(race.config.engineId!==stockEngineId(race.config.car.id)?{engineId:race.config.engineId}:{}),...(Object.values(race.config.wear||{}).some(n=>n<100)?{wear:{...race.config.wear}}:{}),...(setupKey(race.config.setup)?{setup:{...race.config.setup}}:{}),
    ...(race.player.dnf?{dnf:{...race.player.dnf}}:{}),
    ...(Number.isInteger(race.seed)?{seed:race.seed,executionVersion:1}:{}),
    eventId: race.eventId, weather: race.weather, carId: race.config.car.id,
    pilotId: race.config.pilot.id, parts: [...race.config.parts],
    condition: race.config.condition, time: race.player.time,
    sectorTimes: race.history.map(row => row.playerTime),
    actions: race.history.map(row => row.cardId),
    slips:race.history.map(row=>row.slip),
    ...(['duel','timeattack'].includes(race.mode)?{lines:race.history.map(row=>row.lineId||'neutral')}:{}),
    ...(race.history.every(row=>row.telemetry)?{telemetry:race.history.map(row=>({...row.telemetry}))}:{}),
    ...(race.manager?{manager:{pilotId:race.config.pilot.id,level:race.manager.level||0,trust:race.manager.trust,fee:race.manager.fee,log:structuredClone(race.manager.log)}}:{}),
    ...(race.mode==='drag'?{drag:structuredClone(race.player.drag)}:race.mode==='drift'?{drift:structuredClone(race.player.drift)}:{})};
}
export function awardRace(career, race) {
  if(race.school)throw Error('Учебные заезды учитываются отдельно от карьеры');
  if (!race.finished || race.awarded || race.runId && career.awardedRuns.includes(race.runId)) throw new Error('Этот заезд нельзя наградить повторно');
  const outcome = raceOutcome(race);
  const pitBill=race.grid?.pitBill||0;
  const record = raceRecord(race);
  const previous = bestFor(career, race.config, race.eventId, race.weather);
  const completedCourse=race.history.length===getEvent(race.eventId,race.routeVersion).sectors.length;
  const improved=!previous||(race.mode==='drift'?record.drift.score>previous.drift.score||record.drift.score===previous.drift.score&&record.time<previous.time:record.time<previous.time);
  const isBest = completedCourse && !race.player.dnf && !race.player.drag?.falseStart && improved;
  let next = structuredClone(career);
  const debtPaid=Math.min(next.repairDebt||0,Math.floor(outcome.reward*.5));
  next.repairDebt=(next.repairDebt||0)-debtPaid;
  next.money += outcome.reward-debtPaid;
  const pitPaid=Math.min(next.money,pitBill);next.money-=pitPaid;next.repairDebt+=pitBill-pitPaid;
  let prizeCar=null;
  if(race.grid&&completedCourse&&outcome.won&&!next.exclusiveRewards?.includes(race.eventId)){
   next.exclusiveRewards=[...(next.exclusiveRewards||[]),race.eventId];
   if(!next.ownedCars.includes(GRID_REWARD))next.ownedCars.push(GRID_REWARD);
   prizeCar=GRID_REWARD;
  }
  if(!race.player.dnf&&!race.player.drag?.falseStart){next.races++;next.eventCompletions={...next.eventCompletions,[race.eventId]:(next.eventCompletions?.[race.eventId]||0)+1};}
  if(race.runId)next.awardedRuns=[...next.awardedRuns,race.runId].slice(-256);
  if (outcome.won) next.wins++;
  next.street += outcome.street;next.streetPeak=Math.max(next.streetPeak||0,next.street);
  next.official += outcome.official;
  next.condition[race.config.car.id] = Math.max(35,
    race.config.condition - (race.player.dnf?.damage||0) - getEvent(race.eventId,race.routeVersion).sectors.slice(0,race.index).reduce((n,s)=>n+s.length,0)/1000*.12
    - race.history.reduce((sum, row) => sum + row.slip, 0) * .5);
  if (isBest) next.bests = [record, ...next.bests.filter(best => best.key !== record.key)].slice(0, 120);
  next.records.unshift({car: race.config.car.name, time: record.time, won: outcome.won,
    eventId: race.eventId, weather: race.weather, medal: outcome.medal,...(race.player.dnf?{dnf:true}:{}),
    ...(race.mode==='drag'?{falseStart:race.player.drag.falseStart}:race.mode==='drift'?{score:race.player.drift.score}:{})});
  next.records = next.records.slice(0, 30);
  // Preserve the legacy all-build Haruna statistic for old saves.
  if (completedCourse && !race.player.dnf && race.eventId === 'haruna') next.best = next.best === null ? record.time : Math.min(next.best, record.time);
  next=settleWear(next,race);
  const teamResult=teamAfterRace(next.team,race,outcome);next.team=teamResult.team;
  const season=settleCup(next,race);next=season.career;

  const challenge=settleChallenge(next,race,outcome);next=challenge.career;
  const player=settlePlayer(next,race,outcome);next=player.career;
  const journey=settleJourney(next,race,outcome);next=journey.career;
  return {career: next, race: {...race, awarded: true, outcome, debtPaid,pitPaid,pitBill,prizeCar, isBest,journeyReport:journey.report,playerReport:player.report,...(challenge.report?{challengeReport:challenge.report}:{}),...(season.report?{seasonReport:season.report}:{}),...(teamResult.feedback?{teamFeedback:teamResult.feedback}:{})}, isBest};
}
export function checkpointFractions(eventId,routeVersion=1) {
  const sectors = getEvent(eventId,routeVersion).sectors;
  const total = sectors.reduce((sum, sector) => sum + sector.length, 0);
  let distance = 0;
  return [0, ...sectors.map(sector => (distance += sector.length) / total)];
}
export function progressAtTime(sectorTimes, elapsed, eventId,routeVersion=1,pits=[]) {
  if (!sectorTimes?.length || elapsed <= 0) return 0;
  const checkpoints = checkpointFractions(eventId,routeVersion);
  let time = 0;
  for (let i = 0; i < sectorTimes.length; i++) {
    if (elapsed <= time + sectorTimes[i]) {
      const delay=pits.includes(i)?PIT_SECONDS:0;
      const fraction = Math.max(0,elapsed-time-delay)/Math.max(.001,sectorTimes[i]-delay);
      return checkpoints[i] + fraction * (checkpoints[i + 1] - checkpoints[i]);
    }
    time += sectorTimes[i];
  }
  return checkpoints[sectorTimes.length];
}
export function cumulativeTimes(times) {
  let elapsed = 0;
  return times.map(time => elapsed += time);
}

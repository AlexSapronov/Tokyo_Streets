// Renderer contract tests use a fake Canvas/clock, not a real browser or layout
// engine. They exercise lifecycle and playback without a preview service.
import test,{beforeEach,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {setLanguage} from '../src/i18n.js';
import {Scene,playbackDuration} from '../src/scene.js';
import {EVENTS} from '../src/data.js';
import {configuration,createRace,resolveSector} from '../src/engine.js';
import {raceRecord} from '../src/progress.js';
import {finishRace} from './helpers.js';
let calls,raf,observers,saved;
function context(){
 const target={};
 return new Proxy(target,{get(object,key){
  if(key in object)return object[key];
  if(key==='createLinearGradient')return ()=>({addColorStop(){}});
  return (...args)=>{for(const value of args)if(typeof value==='number')assert.ok(Number.isFinite(value),`${String(key)} received a nonfinite value`);calls.push([key,...args]);};
 },set(object,key,value){object[key]=value;return true;}});
}
function canvas(width=1100,height=580){const ctx=context(),listeners=new Map();return {width,height,listeners,getContext:()=>ctx,getBoundingClientRect:()=>({width,height}),addEventListener:(name,handler)=>listeners.set(name,handler),removeEventListener:name=>listeners.delete(name)};}
beforeEach(()=>{
 calls=[];raf=new Map();observers=[];saved=new Map();
 const stubs={window:{devicePixelRatio:1},document:{createElement:()=>canvas()},
  Image:class {complete=true;naturalWidth=130;},
  ResizeObserver:class {constructor(callback){this.callback=callback;this.disconnected=false;observers.push(this);}observe(){}disconnect(){this.disconnected=true;}},
  requestAnimationFrame:callback=>{const id=raf.size+1;raf.set(id,callback);return id;},
  cancelAnimationFrame:id=>raf.delete(id)};
 for(const [key,value] of Object.entries(stubs)){saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});}
});
afterEach(()=>{for(const [key,descriptor] of saved){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
function race(){return createRace(configuration('ae86','ren'),'dry');}
test('scene teardown disconnects resize observation and does not schedule another frame',()=>{
 const scene=new Scene(canvas(),race());const count=raf.size;scene.destroy();
 assert.equal(observers[0].disconnected,true);assert.ok(raf.size<count);
 const before=raf.size;scene.loop(500);assert.equal(raf.size,before);
});
test('pause freezes sector time and resume preserves remaining playback duration',t=>{
 let clock=0;t.mock.method(performance,'now',()=>clock);
 const initial=race(),scene=new Scene(canvas(),initial),next=resolveSector(initial,'balanced');
 scene.animateSector(next,null,1000);scene.loop(250);const elapsed=scene.elapsed;
 clock=250;scene.setPaused(true);scene.loop(900);assert.equal(scene.elapsed,elapsed);
 clock=900;scene.setPaused(false);scene.loop(900);assert.equal(scene.elapsed,elapsed);
 scene.loop(1650);assert.equal(scene.elapsed,next.player.time);scene.destroy();
});
test('speed change preserves current position and changes the remaining wall-clock duration',t=>{
 let clock=0;t.mock.method(performance,'now',()=>clock);
 const initial=race(),scene=new Scene(canvas(),initial),next=resolveSector(initial,'balanced');
 scene.animateSector(next,null,1000);scene.loop(400);const before=scene.elapsed;
 clock=400;scene.setSpeed(2);scene.loop(400);assert.equal(scene.elapsed,before);
 scene.loop(700);assert.equal(scene.elapsed,next.player.time);scene.destroy();
});
test('speed changes while paused do not move the car before resume',t=>{
 let clock=0;t.mock.method(performance,'now',()=>clock);
 const initial=race(),scene=new Scene(canvas(),initial),next=resolveSector(initial,'balanced');
 scene.animateSector(next,null,1000);scene.loop(200);clock=200;scene.setPaused(true);const elapsed=scene.elapsed;
 clock=600;scene.setSpeed(2);scene.loop(900);assert.equal(scene.elapsed,elapsed);
 clock=900;scene.setPaused(false);scene.loop(900);assert.equal(scene.elapsed,elapsed);
 scene.loop(1300);assert.equal(scene.elapsed,next.player.time);scene.destroy();
});
test('completing an animation triggers once even when the callback destroys the scene',t=>{
 t.mock.method(performance,'now',()=>0);
 const initial=race(),scene=new Scene(canvas(),initial),next=resolveSector(initial,'balanced');let complete=0;
 scene.onComplete=()=>{complete++;scene.destroy();};scene.animateSector(next,null,100);
 scene.loop(100);const remaining=raf.size;scene.loop(200);assert.equal(complete,1);assert.equal(raf.size,remaining);
});
test('full replay can finish without calling an economic transaction',t=>{
 t.mock.method(performance,'now',()=>0);
 const complete=finishRace(configuration('ae86','ren'),'dry','yokohama');
 const record=raceRecord(complete),snapshot=structuredClone(complete);
 const scene=new Scene(canvas(),createRace(complete.config,'dry','yokohama'));let finished=0;
 scene.onComplete=()=>finished++;scene.replay(record,1000);scene.loop(500);assert.ok(scene.elapsed>0&&scene.elapsed<record.time);
 scene.loop(1000);scene.loop(1200);assert.equal(finished,1);assert.equal(scene.elapsed,record.time);assert.deepEqual(complete,snapshot);scene.destroy();
});
test('every scene theme renders its initial state and drag preparation ghost without nonfinite coordinates',()=>{
 for(const event of EVENTS){
  const initial=createRace(configuration('evo','ren'),'rain',event.id),scene=new Scene(canvas(),initial);
  if(event.mode==='drag'){scene.ghost=raceRecord(finishRace(initial.config,'rain',event.id));scene.showGhost=true;}
  scene.draw();assert.ok(calls.some(call=>call[0]==='drawImage'));scene.destroy();
 }
});
test('static environment is cached between frames and rebuilt on resize',()=>{
 const scene=new Scene(canvas(),race()),render=scene.renderBackground.bind(scene);let rebuilds=0;
 scene.renderBackground=()=>{rebuilds++;render();};scene.draw();
 assert.equal(rebuilds,0,'camera must reuse cached track and scenery');
 observers[0].callback();assert.equal(rebuilds,1);scene.destroy();
});
test('solo drift draws yaw and its recorded ghost without inventing an AI car',t=>{
 t.mock.method(performance,'now',()=>0);
 const config=configuration('ae86','ren'),complete=finishRace(config,'dry','ebisu'),record=raceRecord(complete);
 const scene=new Scene(canvas(),complete,record,true);calls=[];scene.draw();
 assert.ok(calls.some(call=>call[0]==='rotate'&&Math.abs(call[1])>.1));
 assert.ok(calls.some(call=>call[0]==='fillText'&&call[1]==='YOU'));
 assert.ok(calls.some(call=>call[0]==='fillText'&&call[1]==='BEST'));
 assert.ok(!calls.some(call=>call[0]==='fillText'&&call[1]==='RIVAL'));
 scene.replay(record,1000);calls=[];scene.loop(250);
 assert.ok(calls.some(call=>call[0]==='fillText'&&call[1]==='REPLAY'));scene.destroy();
});
test('drift replay with a spin remains finite through its full rotation',t=>{
 t.mock.method(performance,'now',()=>0);
 const config=configuration('chaser','aki'),complete=finishRace(config,'rain','ebisu');
 const record=raceRecord(complete);record.drift.clips[0].spin=true;record.drift.clips[0].valid=false;
 const scene=new Scene(canvas(),createRace(config,'rain','ebisu'));scene.replay(record,1000);
 scene.loop(20);scene.loop(60);scene.loop(1000);assert.equal(scene.elapsed,record.time);scene.destroy();
});
test('run-off stops both cars off the road without projecting a retired rival to the finish',()=>{
 let initial=race(),retired=resolveSector(initial,'balanced');
 retired.player.dnf={damage:30};retired.opponent.dnf={damage:30};retired.finished=true;
 const scene=new Scene(canvas(),retired),poses=[];scene.elapsed=1000;
 scene.drawCar=(...args)=>poses.push(args);scene.draw();
 assert.equal(poses.length,2);for(const pose of poses){assert.ok(pose[0]<1);assert.equal(Math.abs(pose[1]),38);assert.match(pose[3],/DNF/);}
 retired={...retired,history:[...retired.history,{...retired.history[0],aiTime:null}]};scene.race=retired;scene.draw();scene.destroy();
});
test('all drag formats keep paddock buildings off the racing strip while circuit scenery remains',()=>{
 for(const event of EVENTS.filter(e=>e.mode==='drag'||e.theme==='circuit')){
  const scene=new Scene(canvas(),createRace(configuration('ae86','ren'),'dry',event.id)),colors=[];
  const polygon=scene.polygon.bind(scene);scene.polygon=(ctx,points,color)=>{colors.push(color);polygon(ctx,points,color);};
  scene.renderBackground();assert.ok(colors.filter(color=>color==='#64716c').length<=6);if(event.mode==='drag')assert.equal(colors.filter(color=>color==='#64716c').length,0);
  scene.destroy();
 }
});

test('recorded braking, slip and attack cues render lights and trails; sound stops on pause and teardown',t=>{
 t.mock.method(performance,'now',()=>0);let initial=race();initial=resolveSector(initial,'balanced');
 const next=resolveSector(initial,'late','late-apex');next.history.at(-1).slip=.8;
 const sound={updates:[],stops:0,update(frame,active){this.updates.push({frame,active});},stop(){this.stops++;}};
 const scene=new Scene(canvas(),initial,null,false,sound);scene.animateSector(next,null,1000);calls=[];scene.loop(150);
 assert.ok(calls.some(call=>call[0]==='fillRect'));assert.ok(calls.some(call=>call[0]==='ellipse'));assert.equal(sound.updates.at(-1).active,true);assert.ok(sound.updates.at(-1).frame.smoke>0);
 scene.setPaused(true);assert.ok(sound.stops>0);scene.loop(300);assert.equal(sound.updates.at(-1).active,false);scene.destroy();assert.ok(sound.stops>1);
});

test('close camera follows recorded progress without touching simulation or rebuilding scenery',()=>{
 const initial=race(),next=resolveSector(initial,'balanced'),scene=new Scene(canvas(),next),before=structuredClone(next);
 scene.follow=true;scene.renderBackground=()=>assert.fail('camera must reuse cached scenery');calls=[];scene.draw();assert.ok(calls.some(call=>call[0]==='setTransform'&&call[1]>1));assert.ok(calls.some(call=>call[0]==='fillRect'));assert.deepEqual(next,before);scene.destroy();
});

test('drag cameras draw a single complete world at start, mid-run and finish on both pixel densities',()=>{
 for(const dpr of [1,2])for(const event of EVENTS.filter(e=>e.mode==='drag')){
  window.devicePixelRatio=dpr;
  const config=configuration('ae86','ren'),finished=finishRace(config,'dry',event.id),record=raceRecord(finished);
  const scene=new Scene(canvas(2048,440),finished),before=structuredClone(finished);
  scene.replayRecord=record;
  for(const follow of [true,false])for(const elapsed of [0,record.time/2,record.time]){
   scene.follow=follow;scene.elapsed=elapsed;scene.cameraState=null;calls=[];scene.draw();
   const worlds=calls.filter(call=>call[0]==='drawImage'&&call[1]===scene.background);
   assert.equal(worlds.length,1,event.id+' must not leave an overview under the close view');
   assert.ok(calls.some(call=>call[0]==='fillRect'&&call[3]===2048&&call[4]===440),'ground covers the entire viewport');
   const [,,x,y,width,height]=worlds[0];
   if(scene.cameraState.zoom>=1)assert.ok(x<=0&&y<=0&&x+width>=2048-1e-6&&y+height>=440-1e-6,event.id+' camera stays inside cached scenery');
   else{assert.ok(x>=0&&y>=0);assert.ok(Math.abs(x-(2048-width)/2)<1e-6);assert.ok(Math.abs(y-(440-height)/2)<1e-6);}
  }
  scene.follow=true;scene.paused=true;scene.cameraState={zoom:2,x:400,y:-2000};calls=[];scene.draw();
  assert.equal(scene.cameraState.x,0);assert.equal(scene.cameraState.y,-440);
  scene.size();calls=[];scene.draw();assert.equal(calls.filter(c=>c[0]==='drawImage'&&c[1]===scene.background).length,1);
  assert.deepEqual(finished,before);scene.destroy();
 }
});

test('rival never advances into an unresolved sector and chosen line has a visible preview',()=>{
 const next=resolveSector(race(),'balanced');next.history[0].aiTime=next.history[0].playerTime/2;next.opponent.time=next.history[0].aiTime;
 const scene=new Scene(canvas(),next),poses=[];scene.elapsed=next.player.time+100;scene.drawCar=(...args)=>poses.push(args);scene.previewLine='inside';calls=[];scene.draw();
 assert.ok(poses[0][0]<=scene.checkpoints[1]);assert.ok(calls.some(call=>call[0]==='setLineDash'&&call[1]?.length===2),'current corner preview draws a selected path');scene.destroy();
});

test('free pan and stepped zoom remain fixed when the car moves and preserve race data',()=>{
 const initial=race(),before=structuredClone(initial),scene=new Scene(canvas(),initial);assert.equal(scene.follow,false);scene.showAll();scene.panBy(-120,-30);const view={...scene.cameraState};
 scene.race=resolveSector(initial,'balanced');scene.elapsed=scene.race.player.time;scene.draw();assert.deepEqual(scene.cameraState,view);assert.deepEqual(initial,before);
 const x=250,y=140,world=[(x-view.x)/view.zoom,(y-view.y)/view.zoom];scene.zoomBy(1,x,y);assert.equal(scene.cameraState.zoom,1.25);assert.ok(Math.abs((x-scene.cameraState.x)/scene.cameraState.zoom-world[0])<1e-8);assert.ok(Math.abs((y-scene.cameraState.y)/scene.cameraState.zoom-world[1])<1e-8);
 scene.zoomBy(1);assert.equal(scene.cameraState.zoom,1.5);scene.zoomBy(-1);assert.equal(scene.cameraState.zoom,1.25);assert.equal(scene.follow,false);scene.focusCar();assert.equal(scene.follow,false);scene.destroy();
});
test('wheel and pointer drag disable following and input handlers are removed on teardown',()=>{
 const c=canvas(),scene=new Scene(c,race());scene.showAll();scene.follow=true;let prevented=0;
 c.listeners.get('wheel')({deltaY:-100,clientX:200,clientY:100,preventDefault(){prevented++;}});assert.equal(scene.cameraState.zoom,1.25);assert.equal(scene.follow,false);assert.equal(prevented,1);
 const before=scene.cameraState.x;c.listeners.get('pointerdown')({button:0,pointerId:4,clientX:20,clientY:30,preventDefault(){}});c.listeners.get('pointermove')({pointerId:4,clientX:70,clientY:40});assert.equal(scene.cameraState.x,before+50);c.listeners.get('pointerup')({pointerId:4});assert.equal(scene.pointer,null);
 c.listeners.get('keydown')({key:'Home',preventDefault(){}});assert.equal(scene.cameraState.zoom,1);c.listeners.get('keydown')({key:'ArrowRight',preventDefault(){}});assert.equal(scene.cameraState.x,-50);scene.destroy();assert.equal(c.listeners.size,0);
});
test('a manual view survives resize and temporary hidden report panels',()=>{
 let width=1100,height=580;const c=canvas();c.getBoundingClientRect=()=>({width,height});const scene=new Scene(c,race());scene.showAll();scene.panBy(-50,-30);const before=scene.viewState;
 width=1400;height=700;scene.size();assert.ok(Math.abs(scene.viewState.worldZoom-before.worldZoom)<1e-8);for(let i=0;i<2;i++)assert.ok(Math.abs(scene.viewState.center[i]-before.center[i])<1e-8);
 width=0;height=0;scene.size();assert.deepEqual(scene.viewState,before);width=1100;height=580;scene.size();for(let i=0;i<2;i++)assert.ok(Math.abs(scene.viewState.center[i]-before.center[i])<1e-8);scene.destroy();
});

test('car reaches the exact visual sector boundary rather than the previous lookup sample',()=>{
 const scene=new Scene(canvas(),race()),end=scene.geometry.pieces[0].end,expected=scene.project(...scene.geometry.at(end));calls=[];scene.drawCar(end,0,'ae86','YOU');const translate=calls.find(call=>call[0]==='translate');assert.ok(Math.abs(translate[1]-expected[0])<1e-8);assert.ok(Math.abs(translate[2]-expected[1])<1e-8);scene.destroy();
});


test('live drift, ghost and replay use the same forward-facing road pose',()=>{
 const complete=finishRace(configuration('s13','ren'),'dry','haruna-drift');for(const clip of complete.player.drift.clips){clip.valid=true;clip.spin=false;clip.angleDegrees=70;}
 const record=raceRecord(complete),scene=new Scene(canvas(),complete,record,true),elapsed=record.time*.43,poses=[];scene.drawCar=(...args)=>poses.push(args);scene.elapsed=elapsed;scene.draw();const live=poses.find(p=>p[3]==='YOU'),ghost=poses.find(p=>p[3]==='BEST');assert.ok(live&&ghost);assert.equal(live[5],ghost[5]);assert.ok(Math.cos(live[5])>0);
 scene.replay(record,1000);scene.elapsed=elapsed;poses.length=0;scene.draw();const replay=poses.find(p=>p[3]==='REPLAY');assert.equal(replay[5],live[5]);scene.destroy();
});


test('sector playback follows simulated travel time, including speed and length, and replay uses the same time scale',t=>{
 t.mock.method(performance,'now',()=>0);const initial=createRace({...configuration('ae86','ren'),routeVersion:3},'dry','haruna',null,42),scene=new Scene(canvas(),initial);let r=initial;const timings=[];
 while(!r.finished){const before=r.player.time;r=resolveSector(r,'balanced');scene.animateSector(r,null);timings.push([r.player.time-before,scene.motion.duration]);assert.equal(scene.motion.duration,playbackDuration(r.player.time-before));scene.loop(scene.motion.duration);assert.equal(scene.elapsed,r.player.time);}
 const shortest=timings.toSorted((a,b)=>a[0]-b[0])[0],longest=timings.toSorted((a,b)=>b[0]-a[0])[0];assert.ok(longest[1]>shortest[1]*2);const record=raceRecord(r);scene.replay(record);assert.equal(scene.motion.duration,playbackDuration(record.time));scene.destroy();
});
test('speed selected between sectors applies to the next execution and replay, including untimed preparation',t=>{
 t.mock.method(performance,'now',()=>0);const initial=race(),scene=new Scene(canvas(),initial),next=resolveSector(initial,'balanced');scene.setSpeed(2);assert.equal(scene.speed,2);scene.animateSector(next,null);assert.equal(scene.motion.duration,playbackDuration(next.player.time)/2);scene.loop(scene.motion.duration);scene.setSpeed(1);assert.equal(scene.speed,1);const record=raceRecord(next);scene.setSpeed(2);scene.replay(record);assert.equal(scene.motion.duration,playbackDuration(record.time)/2);scene.destroy();assert.equal(playbackDuration(0),900);assert.equal(playbackDuration(0,2),450);assert.equal(playbackDuration(.2),350);
});


test('previewing an upcoming sector frames its actual boundaries without changing the race or replay clock',()=>{
 const r=createRace({...configuration('ae86','ren'),routeVersion:3},'dry','haruna',null,42),snapshot=structuredClone(r),scene=new Scene(canvas(),r),elapsed=scene.elapsed;scene.focusSector(1);assert.equal(scene.previewSector,1);assert.equal(scene.follow,false);for(const value of Object.values(scene.cameraState))assert.ok(Number.isFinite(value));const view=structuredClone(scene.cameraState);scene.focusSector(99);assert.deepEqual(scene.cameraState,view);calls=[];scene.draw();assert.ok(calls.some(c=>c[0]==='fillText'&&c[1]==='ВХОД 2'));assert.ok(calls.some(c=>c[0]==='fillText'&&c[1]==='ВЫХОД 2'));assert.equal(scene.elapsed,elapsed);assert.deepEqual(r,snapshot);scene.animateSector(resolveSector(r,'balanced'),null,1000);assert.equal(scene.previewSector,null);scene.focusSector(2);assert.equal(scene.previewSector,null);scene.destroy();
});

test('map canvas labels use the selected language without changing checkpoint positions',()=>{
 document.documentElement={};const scene=new Scene(canvas(),race());scene.focusSector(0);
 try{
  setLanguage('ru');calls=[];scene.drawDecisionGuide(0);const ru=calls.filter(c=>c[0]==='fillText'&&/ВХОД|ВЫХОД/.test(c[1]));assert.equal(ru.length,2);
  setLanguage('en');calls=[];scene.drawDecisionGuide(0);const en=calls.filter(c=>c[0]==='fillText'&&/ENTRY|EXIT/.test(c[1]));assert.equal(en.length,2);assert.deepEqual(en.map(c=>c.slice(2)),ru.map(c=>c.slice(2)));assert.ok(calls.filter(c=>c[0]==='fillText').every(c=>!/[А-Яа-яЁё]/.test(c[1])));
 }finally{setLanguage('ru');scene.destroy();}
});

test('field renderer draws three separately recorded rivals in live runs and replays across laps',()=>{
 let r=createRace(configuration('nsx','ren',['slicks','brakes','cooling','lsd']),'dry','tsukuba-grid',null,42);for(let i=0;i<12;i++)r=resolveSector(r,'balanced');
 const scene=new Scene(canvas(),r);calls=[];scene.loop(100);for(const id of ['KEI','RIKA','DAICHI'])assert.ok(calls.some(c=>c[0]==='fillText'&&c[1].startsWith(id)),id);
 const record=raceRecord(r);scene.replay(record,1000);calls=[];scene.loop(performance.now()+500);for(const id of ['KEI','RIKA','DAICHI'])assert.ok(calls.some(c=>c[0]==='fillText'&&c[1].startsWith(id)));scene.destroy();
});

test('minimap projection is shared between frames and invalidated on resize',()=>{
 const scene=new Scene(canvas(),race());
 scene.draw();const points=scene.minimapPoints;assert.ok(points.length>100);
 scene.setPaused(true);scene.draw();assert.equal(scene.minimapPoints,points);
 scene.size();scene.draw();assert.notEqual(scene.minimapPoints,points);scene.destroy();
});

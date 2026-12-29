// Run from the repository root. The browser context never shares a player profile.
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {newCareer,SAVE_KEY,slotKey} from '../src/storage.js';

const server=createServer(async(req,res)=>{
 const file=req.url.split('?')[0].slice(1)||'index.html';
 if(!/^(src\/[-\w]+\.js|assets\/[\w/-]+\.webp|index.html|style.css)$/.test(file))return res.writeHead(404).end();
 try{
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'image/webp');
  res.end(await readFile(file));
 }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port;
let browser;
try{
 browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined)});
 const context=await browser.newContext({viewport:{width:1366,height:768}});
 const page=await context.newPage();
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.setDefaultTimeout(7000);
 const click=id=>page.locator(id).click();
 const saved=(key=SAVE_KEY)=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
 const waitSave=(key,prop,value)=>page.waitForFunction(([k,p,v])=>JSON.parse(localStorage.getItem(k))?.[p]===v,[key,prop,value]);
 async function accelerate(){
  await page.evaluate(async()=>{
   const {Scene}=await import('./src/scene.js');
   const {animateSector,replay}=Scene.prototype;
   Scene.prototype.animateSector=function(next,ghost){
    if(window.failStart){window.failStart=false;throw Error('injected motion failure');}
    if(window.failFinish&&next.finished){window.failFinish=false;next.awarded=true;}
    animateSector.call(this,next,ghost,50);
   };
   Scene.prototype.replay=function(record){replay.call(this,record,500);};
  });
 }
 async function sector(){
  await click('#execute');
  await page.waitForFunction(()=>!document.querySelector('#execute')?.disabled);
 }
 await page.goto(url);
 await click('#welcome-drive');await accelerate();await click('#start');
 for(let i=0;i<11;i++){
  if(i===1)await click('[data-card="attack"]');
  if(i===3)await click('[data-card="breathe"]');
  if(i===4)await click('[data-card="balanced"]');
  await sector();
 }
 await page.waitForSelector('#school-next');
 await click('#school-free');
 assert.equal((await saved()).school.step,1);
 assert.equal((await saved()).races,0);
 await click('#start');
 await page.evaluate(()=>{window.failStart=true;window.failFinish=true;});
 await sector();
 assert.match(await page.innerText('#toast'),/injected/);
 await sector();await click('#restart');await click('#confirm-restart');
 for(let i=0;i<11;i++)await sector();
 assert.equal((await saved()).races,0);
 assert.match(await page.innerText('#toast'),/повторно/);
 await sector();await waitSave(SAVE_KEY,'races',1);
 const finished=await saved();
 assert.equal(finished.bests.length,1);
 await page.reload();await page.waitForSelector('#start');await accelerate();
 assert.deepEqual(await saved(),finished);
 await click('#replay-best');await page.waitForSelector('#stop-replay');
 await page.waitForSelector('#start');
 assert.deepEqual(await saved(),finished);
 const old={...newCareer(),version:1,money:777,pilot:'aki',eventId:'tsukuba-grid',helpSeen:true};
 await click('#saves');
 await page.locator('[data-slot-import="2"]').setInputFiles({name:'old.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(old))});
 await click('#slot-confirm');await click('[data-slot-load="2"]');await click('#slot-confirm');
 await page.waitForSelector('#modal',{state:'hidden'});
 await page.selectOption('#weather','rain');await waitSave(slotKey(2),'weather','rain');
 const imported=await saved(slotKey(2));
 assert.deepEqual([imported.money,imported.pilot,imported.legacyDriver.pilot,imported.eventId],[777,'ren','aki','haruna']);
 await page.reload();await page.waitForSelector('#start');
 assert.deepEqual(await saved(slotKey(2)),imported);
 const second=await page.context().newPage();second.on('pageerror',e=>errors.push(e.message));
 await second.goto(url);await second.waitForSelector('#start');
 await click('#saves');await click('[data-slot-load="1"]');await click('#slot-confirm');
 await page.waitForSelector('#modal',{state:'hidden'});
 await second.selectOption('#weather','dry');await second.waitForSelector('#save-warning');
 assert.deepEqual(await saved(),finished);assert.deepEqual(await saved(slotKey(2)),imported);
 await second.close();
 for(const [width,height] of [[390,844],[412,915],[1366,768]]){
  await page.setViewportSize({width,height});
  for(const lang of ['en','ru']){
   await page.selectOption('#language-select',lang);
   await page.selectOption('#event-select','haruna');
   await page.evaluate(()=>window.scrollTo(0,0));
   const box=await page.locator('#start').boundingBox();
   console.log(lang,width,box);
   assert.ok(box&&box.x>=0&&box.x+box.width<=width&&box.y>=0);
   if(width<800){
    assert.ok(box.y+box.height<=height);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   }else assert.equal(await page.locator('.race-session #start').count(),1);
   await page.focus('#start');
   assert.equal(await page.evaluate(()=>document.activeElement.id),'start');
  }
 }
 assert.deepEqual(errors,[]);
 console.log('Browser OK: school, retry after injected faults, restart, finish, reload, replay, v1 import, slots and conflict');
}finally{await browser?.close();server.close();}

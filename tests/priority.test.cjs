const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync('TabSpeech/autoReadWorker.js','utf8');
function setup() {
  let listener, tail = Promise.resolve(), serial = 0;
  let active, manualRequest = 'manual-old';
  const events = [], tabs = new Map();
  const ctx = vm.createContext({
    importScripts(){}, URL, Date, console:{info(){}},
    crypto:{randomUUID:()=> 'id-'+(++serial)},
    vvBeforeManualStart:null, vvKick:null, RunStopSpeech(){},
    vvOriginalBoundary(){}, speechHtmlPath:'speechSynthesis.html',
    vvSerial:fn=> (tail=tail.then(fn)), vvActive:async()=>active,
    vvClose:async()=>{events.push(['close',active?.tabId]);active=undefined;},
    vvBadge:async()=>{}, setupOffscreenDocument:async()=>{},
    chromeTabsSendMessageWrap:(id,m)=>events.push([m.type,id]),
    chrome:{runtime:{onConnect:{addListener:fn=>{listener=fn;}},sendMessage:async m=>{assert.equal(active.tabId,m.tabId);events.push(['start',m.tabId]);}},
      storage:{local:{get:async()=>({vvAutoReadChatGPT:true,vvSettings:{engine:'voicevox'}})},session:{remove:async key=>{if(key==='vvManualRequest')manualRequest=undefined;},set:async data=>{if(data.vvActive)active=data.vvActive;}}},
      tabs:{get:async id=>({id,active:tabs.get(id),windowId:id,url:'https://chatgpt.com/c/test'})},windows:{get:async()=>({focused:true})}}
  });
  vm.runInContext(source,ctx);
  function port(id,armed=true) {
    let receive;const replies=[];tabs.set(id,true);
    listener({name:'vv-auto-chatgpt',sender:{frameId:0,tab:{id},url:'https://chatgpt.com/c/test'},postMessage:m=>replies.push(m),onDisconnect:{addListener(){}},onMessage:{addListener:fn=>{receive=fn;}}});
    const token=String(id).padStart(36,'0');
    const arm = ()=>receive({type:'arm',token});
    if (armed) arm();
    return {token,replies,arm,ready:()=>tail,send:(seq)=>{receive({type:'segment',token,seq,text:'テスト。'});return tail;}};
  }
  return {port,events,tabs,ctx,active:()=>active,setActive:v=>{active=v;},manual:()=>manualRequest,finish:()=>ctx.EndSpeechEventHandler({id:active.id,tabId:active.tabId})};
}
test('new automatic speech replaces manual speech and invalidates delayed manual request',async()=>{
  const s=setup();s.setActive({id:'manual',tabId:1});const b=s.port(2);
  await b.send(1);
  assert.deepEqual(s.events,[['close',1],['StopSpeech',1],['start',2]]);
  assert.equal(s.manual(),undefined);
});
test('new automatic turn cancels the old turn and rejects its queued continuation',async()=>{
  const s=setup();const a=s.port(1),b=s.port(2);
  await a.send(1);
  // B is armed after A starts: start a fresh token on a new port.
  const newer=s.port(3);await newer.send(1);
  assert.deepEqual(s.events,[['start',1],['close',1],['start',3]]);
  assert.ok(a.replies.some(m=>m.type==='cancel' && m.token===a.token));
  await a.send(2);assert.equal(s.active().tabId,3);
  assert.equal(a.replies.at(-1).error,'AUTO_CANCELLED');
  await b.send(1);assert.equal(s.active().tabId,3);
});
test('an inactive tab cannot start a new turn but an accepted turn may continue',async()=>{
  const s=setup();const a=s.port(1);s.tabs.set(1,false);await a.send(1);
  assert.equal(a.replies.at(-1).error,'AUTO_NOT_ALLOWED');
  s.tabs.set(1,true);await a.send(1);await s.finish();
  s.tabs.set(1,false);await a.send(2);
  assert.equal(s.active().tabId,1);
});
test('manual start hook invalidates accepted automatic token',async()=>{
  const s=setup();const a=s.port(1);await a.send(1);await s.finish();
  await s.ctx.vvBeforeManualStart();await a.send(2);
  assert.equal(a.replies.at(-1).error,'AUTO_CANCELLED');
});
test('armed active tab receives ready and can start after moving to another tab',async()=>{
  const s=setup();const a=s.port(1);
  await a.ready();
  assert.ok(a.replies.some(m=>m.type==='ready' && m.token===a.token));
  s.tabs.set(1,false);await a.send(1);
  assert.equal(s.active().tabId,1);
});
test('older queued first segment does not cancel a newer armed tab',async()=>{
  const s=setup();const a=s.port(1);await a.ready();
  const starting=a.send(1);
  const b=s.port(2);
  await starting;await b.ready();
  assert.equal(b.replies.some(m=>m.type==='cancel'),false);
  await b.send(1);
  assert.deepEqual(s.events,[['start',1],['close',1],['start',2]]);
  await a.send(2);
  assert.equal(a.replies.at(-1).error,'AUTO_CANCELLED');
  assert.equal(s.active().tabId,2);
});
test('first segment does not cancel an idle tab preparing a new question',async()=>{
  const s=setup();const idle=s.port(2,false);const a=s.port(1);
  await a.send(1);
  assert.equal(idle.replies.some(m=>m.type==='cancel'),false);
  idle.arm();await idle.ready();await idle.send(1);
  assert.deepEqual(s.events,[['start',1],['close',1],['start',2]]);
});

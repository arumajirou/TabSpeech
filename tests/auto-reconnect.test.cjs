const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const {autoFreshResponse} = require('../TabSpeech/autoReadContent.js');
const source = fs.readFileSync('TabSpeech/autoReadContent.js','utf8');
test('hidden alternate response does not block the new visible response',()=>{
  const next = {id:'new',modern:true,visible:true};
  assert.equal(autoFreshResponse([{id:'old',modern:true},next,{id:'hidden',modern:true,visible:false}],new Set(['old']),'old'),next);
});
async function setup() {
  let now = 100000, timer, serial = 0, responses = [];
  const handlers = new Map(), ports = [];
  const button = {style:{},dataset:{},textContent:''};
  const root = {getClientRects:()=>[{}],closest:()=>null,cloneNode:()=>({querySelectorAll:()=>[],textContent:'テスト。'})};
  const response = {parentElement:null,matches:()=>true,getAttribute:key=>key==='data-message-id'?'new':null,querySelector:()=>null,querySelectorAll:()=>[root],getClientRects:()=>[{}],closest:()=>null};
  const document = {visibilityState:'visible',hidden:false,body:{append(){}},createElement:()=>button,querySelectorAll:sel=>sel==='button'?[]:responses,addEventListener(){}};
  const window = {addEventListener:(name,fn)=>handlers.set(name,fn)};
  const chrome = {runtime:{connect:()=>{
    let onMessage,onDisconnect;
    const posted = [];
    const port = {posted,postMessage:m=>posted.push(m),onMessage:{addListener:fn=>{onMessage=fn;}},onDisconnect:{addListener:fn=>{onDisconnect=fn;}},reply:m=>onMessage(m),disconnect:()=>onDisconnect()};
    ports.push(port);return port;
  }},storage:{local:{get:async()=>({vvAutoReadChatGPT:true})},onChanged:{addListener(){}}}};
  vm.runInNewContext(source,{document,window,chrome,location:{pathname:'/c/test'},crypto:{randomUUID:()=>String(++serial).padStart(36,'0')},Date:{now:()=>now},MutationObserver:class{observe(){}},setInterval:fn=>{timer=fn;return 1;},clearInterval:()=>{timer=undefined;},clearTimeout(){},console});
  await new Promise(resolve=>setImmediate(resolve));
  return {ports,button,send:()=>handlers.get('keydown')({isTrusted:true,key:'Enter',target:{closest:()=>true}}),show:()=>{responses=[response];},advance:ms=>{now+=ms;timer?.();}};
}
test('pre-speech disconnect reconnects and queues until ready acknowledgment',async()=>{
  const s=await setup();s.send();const first=s.ports[0];const token=first.posted[0].token;
  first.disconnect();s.show();s.advance(1100);s.advance(250);
  const second=s.ports[1];assert.equal(second.posted.length,1);assert.equal(second.posted[0].token,token);
  first.reply({type:'ready',token});assert.equal(second.posted.length,1);
  second.reply({type:'ready',token});assert.equal(second.posted[1].type,'segment');assert.equal(second.posted[1].seq,1);
  assert.equal(second.posted[1].text,'テスト。');
  second.disconnect();s.advance(10000);assert.equal(s.ports.length,2);
  s.send();assert.equal(s.ports.length,3);assert.notEqual(s.ports[2].posted[0].token,token);
});
test('no ready acknowledgment stops after bounded retries',async()=>{
  const s=await setup();s.send();s.advance(5001);s.advance(5001);s.advance(5001);
  assert.equal(s.ports.length,3);assert.match(s.button.textContent,/再接続上限/);
});

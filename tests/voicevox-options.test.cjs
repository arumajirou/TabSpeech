const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync('TabSpeech/voicevoxOptions.js','utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const response = ids => [{name:'Voice',styles:ids.map(id=>({id,name:'Talk',type:'talk'}))}];
function setup(settings={engine:'voicevox',speaker:'99'}) {
  const elements = Object.fromEntries(['engine','port','speaker','speed','pitch','intonation','volume','pauseMedia','status','reload','save','test','stop'].map(id=>[id,{value:'',disabled:false,textContent:''}]));
  const speaker = elements.speaker;
  let selected = '';
  speaker.options = [];
  Object.defineProperty(speaker,'value',{get:()=>selected,set:value=>{selected=speaker.options.some(o=>o.value===String(value))?String(value):'';}});
  speaker.replaceChildren = (...options) => { speaker.options = options; selected = options[0]?.value || ''; };
  const requests = [];
  const saved = [];
  const ctx = vm.createContext({document:{getElementById:id=>elements[id]},Option:function(label,value){this.label=label;this.value=String(value);},chrome:{storage:{local:{get:async()=>({vvSettings:settings}),set:async data=>saved.push(data)}}},vvFetch:(path,opts,signal,port)=>new Promise((resolve,reject)=>requests.push({port,resolve:result=>resolve({json:async()=>result}),reject}))});
  vm.runInContext(source,ctx);
  return {elements,requests,saved};
}
test('missing saved speaker falls back to valid selection including zero',async()=>{
  const {elements:e,requests:r,saved}=setup();
  await tick();
  r[0].resolve(response([0,5]));
  await tick();
  assert.equal(e.speaker.value,'0');
  assert.equal(e.speaker.disabled,false);
  assert.equal(e.test.disabled,false);
  assert.match(e.status.textContent,/Loaded: 2 styles/);
  await e.save.onclick();
  assert.equal(saved[0].vvSettings.speaker,'0');
});
test('empty or non-talk response does not report success',async()=>{
  const {elements:e,requests:r}=setup();
  await tick();
  r[0].resolve([{name:'Voice',styles:[{id:4,name:'Song',type:'sing'}]}]);
  await tick();
  assert.match(e.status.textContent,/NO_TALK_STYLES/);
  assert.equal(e.save.disabled,true);
  assert.equal(e.test.disabled,true);
});
test('late old success cannot overwrite current port failure',async()=>{
  const {elements:e,requests:r}=setup();
  await tick();
  e.port.value='50022';
  const pending=e.port.onchange();
  r[1].reject(new Error('NETWORK_FAILED'));
  await pending;
  r[0].resolve(response([3]));
  await tick();
  assert.equal(r[1].port,'50022');
  assert.match(e.status.textContent,/50022.*NETWORK_FAILED/);
  assert.equal(e.speaker.options.length,0);
  assert.equal(e.test.disabled,true);
});
test('late old failure cannot overwrite current port success',async()=>{
  const {elements:e,requests:r}=setup();
  await tick();
  e.port.value='50022';
  const pending=e.port.onchange();
  r[1].resolve(response([3,8]));
  await pending;
  r[0].reject(new Error('OLD_FAILURE'));
  await tick();
  assert.match(e.status.textContent,/Loaded: 2 styles \(50022\)/);
  assert.equal(e.speaker.value,'3');
  assert.equal(e.save.disabled,false);
});
test('0.26.2 streaming_talk styles are selectable and saved',async()=>{
  const {elements:e,requests:r,saved}=setup({engine:'voicevox',port:'50022',speaker:'3'});
  await tick();
  assert.equal(r[0].port,'50022');
  r[0].resolve([{name:'Voice',styles:Array.from({length:128},(_,id)=>({id,name:'Talk',type:'streaming_talk'}))}]);
  await tick();
  assert.equal(e.speaker.options.length,128);
  assert.equal(e.speaker.value,'3');
  assert.equal(e.test.disabled,false);
  assert.match(e.status.textContent,/Loaded: 128 styles/);
  await e.save.onclick();
  assert.equal(saved[0].vvSettings.speaker,'3');
});
test('mixed response keeps talk and streaming_talk only',async()=>{
  const {elements:e,requests:r}=setup();
  await tick();
  r[0].resolve([{name:'Voice',styles:['talk','streaming_talk','sing','frame_decode','singing_teacher'].map((type,id)=>({id,name:type,type}))}]);
  await tick();
  assert.deepEqual(e.speaker.options.map(o=>o.value).join(','),'0,1');
});

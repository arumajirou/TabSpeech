const test = require('node:test');
const assert = require('node:assert/strict');
const {AutoReadCursor,autoFreshResponse} = require('../TabSpeech/autoReadContent.js');
test('first stable sentence before completion',()=>{
  const c = new AutoReadCursor();
  assert.deepEqual(c.update('最初の文。次'),[]);
  assert.deepEqual(c.update('最初の文。次の文'),['最初の文。']);
  assert.deepEqual(c.update('最初の文。次の文'),[]);
  assert.deepEqual(c.update('最初の文。次の文です',true),['次の文です']);
  assert.deepEqual(c.update('最初の文。次の文です',true),[]);
});
test('unspoken text can change without repeating the spoken prefix',()=>{
  const c = new AutoReadCursor();
  c.update('一文。仮');
  assert.deepEqual(c.update('一文。仮の文'),['一文。']);
  assert.deepEqual(c.update('一文。修正'),[]);
  assert.deepEqual(c.update('一文。修正済み',true),['修正済み']);
});
test('spoken prefix revision stops rather than duplicating',()=>{
  const c = new AutoReadCursor();
  c.update('一文。'); c.update('一文。');
  assert.throws(()=>c.update('変更。'),/AUTO_TEXT_CHANGED/);
});
test('long output uses bounded chunks with no broken surrogate',()=>{
  const c = new AutoReadCursor();
  const text = 'あ'.repeat(1599)+'😀'+'い'.repeat(1700);
  const parts = c.update(text,true);
  assert.ok(parts.every(p=>p.length<=1600));
  assert.equal(parts.join(''),text);
});
test('response limit stops before queueing',()=>{
  assert.throws(()=>new AutoReadCursor().update('あ'.repeat(24001),true),/LIMIT/);
});
test('does not emit unfinished text until completion',()=>{
  const c = new AutoReadCursor();
  assert.deepEqual(c.update('生成中'),[]);
  assert.deepEqual(c.update('生成中'),[]);
  assert.deepEqual(c.update('生成中',true),['生成中']);
});
test('stable prefix ending in decimal point is not a sentence boundary',()=>{
  const c = new AutoReadCursor();
  c.update('値は3.');
  assert.deepEqual(c.update('値は3.14です'),[]);
  assert.deepEqual(c.update('値は3.14です。'),[]);
  assert.deepEqual(c.update('値は3.14です。次'),['値は3.14です。']);
});
test('modern response selection excludes history and requires the last known anchor',()=>{
  const prior = {id:'old',modern:true};
  const next = {id:'new',modern:true};
  const old = new Set(['old']);
  assert.equal(autoFreshResponse([prior],old,'old'),null);
  assert.equal(autoFreshResponse([next,prior],old,'old'),null);
  assert.equal(autoFreshResponse([next],old,'old'),null);
  assert.equal(autoFreshResponse([prior,next],old,'old'),next);
  assert.equal(autoFreshResponse([prior,next,{id:'other',modern:true}],old,'old'),null);
  assert.equal(autoFreshResponse([prior,{id:null,modern:true}],old,'old'),null);
});
test('modern response in a new empty conversation can be identified',()=>{
  const next = {id:'new',modern:true};
  assert.equal(autoFreshResponse([next],new Set(),null),next);
  assert.equal(autoFreshResponse([{id:'old',modern:false}],new Set(),null),null);
});
test('idle tail flush does not finalize the response or repeat it',()=>{
  const c = new AutoReadCursor();
  c.update('末尾');
  assert.deepEqual(c.update('末尾',false,true),['末尾']);
  assert.equal(c.finished,false);
  assert.deepEqual(c.update('末尾',false,true),[]);
  assert.deepEqual(c.update('末尾。次の文。',true),['。次の文。']);
});

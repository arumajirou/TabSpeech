const test = require('node:test');
const assert = require('node:assert/strict');
const {AutoReadCursor} = require('../TabSpeech/autoReadContent.js');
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

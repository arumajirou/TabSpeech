const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync('TabSpeech/voicevox.js','utf8'),ctx);
test('UTF-16 offsets and split', () => {
  const text = ' A。😀！' + 'あ'.repeat(300);
  const chunks = ctx.vvChunks(text);
  assert.equal(chunks.map(c => c.text).join(''),text);
  for (const c of chunks) assert.equal(text.slice(c.index,c.index + c.text.length),c.text);
});
test('short initial chunk preserves offsets', () => {
  const text = 'あ'.repeat(200);
  const chunks = ctx.vvChunks(text);
  assert.equal(chunks[0].text.length,64);
  assert.equal(chunks.map(c => c.text).join(''),text);
  assert.equal(chunks[1].index,64);
});
test('one chunk ahead, sequential synthesis', async () => {
  const calls = [];
  const chunks = [{text:'a'},{text:'b'},{text:'c'}];
  const waves = ctx.vvWaves(chunks, async c => { calls.push(c.text); return c.text; });
  assert.equal((await waves.next()).value.blob,'a');
  assert.deepEqual(calls,['a','b']);
  assert.equal((await waves.next()).value.blob,'b');
  assert.deepEqual(calls,['a','b','c']);
  assert.equal((await waves.next()).value.blob,'c');
  assert.equal((await waves.next()).done,true);
});
test('prefetch failure is delivered when consumed', async () => {
  const waves = ctx.vvWaves([{text:'a'},{text:'b'}], async c => {
    if (c.text === 'b') throw new Error('failed');
    return c.text;
  });
  assert.equal((await waves.next()).value.blob,'a');
  await assert.rejects(waves.next(), /failed/);
});
test('only approved loopback ports are allowed', () => {
  assert.equal(ctx.vvBase(), 'http://127.0.0.1:50021');
  assert.equal(ctx.vvBase(50022), 'http://127.0.0.1:50022');
  assert.equal(ctx.vvBase('50022'), 'http://127.0.0.1:50022');
  assert.equal(ctx.vvBase('https://example.org'), 'http://127.0.0.1:50021');
});
test('both synthesis calls use the selected port', async () => {
  const urls = [];
  ctx.AbortSignal = AbortSignal;
  ctx.URLSearchParams = URLSearchParams;
  ctx.fetch = async url => {
    urls.push(url);
    return {ok:true, json:async () => ({}), blob:async () => 'wave'};
  };
  try {
    assert.equal(await ctx.vvWave('test',{port:'50022',speaker:3}), 'wave');
    assert.equal(urls.length,2);
    assert.ok(urls[0].startsWith('http://127.0.0.1:50022/audio_query?'));
    assert.ok(urls[1].startsWith('http://127.0.0.1:50022/synthesis?'));
  } finally { delete ctx.fetch; }
});
test('synthesis stays at unity gain for every playback volume', async () => {
  ctx.AbortSignal = AbortSignal;
  ctx.URLSearchParams = URLSearchParams;
  const scales = [];
  ctx.fetch = async (url,options) => {
    if (url.includes('/synthesis?')) scales.push(JSON.parse(options.body).volumeScale);
    return {ok:true,json:async()=>({}),blob:async()=> 'wave'};
  };
  try {
    for (const volume of ['0','0.25','1']) await ctx.vvWave('test',{speaker:3,volume});
    assert.deepEqual(scales,[1,1,1]);
  } finally { delete ctx.fetch; }
});
test('numeric settings', () => {
  assert.equal(ctx.vvNumber('bad',1,0,2),1);
  assert.equal(ctx.vvNumber(10,1,0,2),2);
});

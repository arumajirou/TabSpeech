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
test('numeric settings', () => {
  assert.equal(ctx.vvNumber('bad',1,0,2),1);
  assert.equal(ctx.vvNumber(10,1,0,2),2);
});

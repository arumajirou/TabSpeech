const el = id => document.getElementById(id);
const status = message => { el('status').textContent = message; };
const fields = ['engine','speaker','speed','pitch','intonation','volume'];
let preview, previewUrl, controller;
function readSettings() {
  const settings = Object.fromEntries(fields.map(key => [key,el(key).value]));
  settings.pauseMedia = el('pauseMedia').checked;
  if (settings.engine === 'voicevox' && !settings.speaker) throw new Error('話者を選択してください / Select a speaker');
  return settings;
}
async function speakers(selected) {
  const result = await (await vvFetch('/speakers')).json();
  el('speaker').replaceChildren();
  for (const character of result) for (const style of character.styles) {
    if (style.type && style.type !== 'talk') continue;
    el('speaker').add(new Option(character.name + ' / ' + style.name,style.id));
  }
  el('speaker').value = String(selected);
  if (!el('speaker').value) status('保存済み話者が見つかりません / Select a speaker');
}
function stopPreview() {
  controller?.abort();
  preview?.pause();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  preview = previewUrl = null;
}
el('stop').onclick = stopPreview;
el('reload').onclick = () => speakers(el('speaker').value || 3).then(() => status('OK')).catch(() => status('VOICEVOX connection failed'));
el('save').onclick = async () => {
  try { await chrome.storage.local.set({vvSettings:readSettings()}); status('保存しました / Saved'); }
  catch (err) { status(err.message); }
};
el('test').onclick = async () => {
  stopPreview();
  const own = new AbortController();
  controller = own;
  try {
    const settings = readSettings();
    if (!settings.speaker) throw new Error('Select a speaker');
    const blob = await vvWave('こんにちは。音声の読み上げテストです。',settings,own.signal);
    if (own.signal.aborted) return;
    previewUrl = URL.createObjectURL(blob);
    preview = new Audio(previewUrl);
    preview.onended = stopPreview;
    await preview.play();
    status('VOICEVOX preview');
  } catch (err) { if (!own.signal.aborted) status('Preview failed: ' + err.name); }
};
(async () => {
  const settings = (await chrome.storage.local.get('vvSettings')).vvSettings || {};
  for (const key of fields.filter(key => key !== 'speaker')) if (settings[key] !== undefined) el(key).value = settings[key];
  el('pauseMedia').checked = settings.pauseMedia === true;
  try { await speakers(settings.speaker ?? 3); }
  catch (_) { status('VOICEVOX connection failed'); }
})();

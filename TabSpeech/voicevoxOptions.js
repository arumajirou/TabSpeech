const el = id => document.getElementById(id);
const status = message => { el('status').textContent = message; };
const fields = ['engine','port','speaker','speed','pitch','intonation','volume'];
let preview, previewUrl, controller;
let speakerRequest = 0;
let loadedPort = null;
let preferredSpeaker = '3';
let initializing = true;
function updateControls() {
  const ready = loadedPort === el('port').value && el('speaker').value !== '';
  el('speaker').disabled = !ready;
  el('test').disabled = initializing || !ready;
  el('save').disabled = initializing || (el('engine').value === 'voicevox' && !ready);
}
function readSettings() {
  const settings = Object.fromEntries(fields.map(key => [key,el(key).value]));
  settings.pauseMedia = el('pauseMedia').checked;
  if (settings.engine === 'voicevox' && (loadedPort !== settings.port || !settings.speaker)) {
    throw new Error('話者一覧の取得と選択が必要です / Load and select a speaker');
  }
  return settings;
}
function talkStyles(result) {
  if (!Array.isArray(result)) throw new Error('INVALID_SPEAKER_RESPONSE');
  const styles = [];
  for (const character of result) {
    if (!Array.isArray(character?.styles)) continue;
    for (const style of character.styles) {
      if (!style || (style.type && !['talk','streaming_talk'].includes(style.type)) || !Number.isInteger(style.id) || style.id < 0) continue;
      styles.push({id:String(style.id),label:String(character.name) + ' / ' + String(style.name)});
    }
  }
  if (!styles.length) throw new Error('NO_TALK_STYLES');
  return styles;
}
async function speakers(selected) {
  const request = ++speakerRequest;
  const port = el('port').value;
  loadedPort = null;
  el('speaker').replaceChildren();
  updateControls();
  status('話者取得中 / Loading speakers: ' + port);
  const current = () => request === speakerRequest && port === el('port').value;
  try {
    const result = await (await vvFetch('/speakers',{},undefined,port)).json();
    if (!current()) return;
    const styles = talkStyles(result);
    const ids = new Set(styles.map(style => style.id));
    const wanted = String(selected ?? preferredSpeaker);
    const chosen = ids.has(wanted) ? wanted : ids.has('3') ? '3' : styles[0].id;
    el('speaker').replaceChildren(...styles.map(style => new Option(style.label,style.id)));
    el('speaker').value = chosen;
    if (el('speaker').value !== chosen) throw new Error('SPEAKER_SELECTION_FAILED');
    preferredSpeaker = chosen;
    loadedPort = port;
    status('取得成功 / Loaded: ' + styles.length + ' styles (' + port + ')' + (chosen !== wanted ? ' / 話者を再選択しました' : ''));
  } catch (err) {
    if (!current()) return;
    loadedPort = null;
    el('speaker').replaceChildren();
    status('話者取得失敗 / Speaker load failed (' + port + '): ' + err.message);
  } finally {
    if (current()) updateControls();
  }
}
function stopPreview() {
  controller?.abort();
  preview?.pause();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  preview = previewUrl = null;
}
el('volume').oninput = () => {
  if (preview) preview.volume = vvNumber(el('volume').value,1,0,1);
};
el('stop').onclick = stopPreview;
el('reload').onclick = () => { stopPreview(); return speakers(el('speaker').value || preferredSpeaker); };
el('port').onchange = () => { stopPreview(); return speakers(preferredSpeaker); };
el('speaker').onchange = () => { preferredSpeaker = el('speaker').value; updateControls(); };
el('engine').onchange = updateControls;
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
    if (loadedPort !== settings.port || !settings.speaker) throw new Error('Select a speaker');
    const text = el('vvTestText')?.value?.trim() || 'こんにちは。音声の読み上げテストです。';
    const blob = await vvWave(text.slice(0,1000),settings,own.signal);
    if (own.signal.aborted) return;
    previewUrl = URL.createObjectURL(blob);
    preview = new Audio(previewUrl);
    preview.volume = vvNumber(el('volume').value,1,0,1);
    preview.onended = stopPreview;
    await preview.play();
    if (!own.signal.aborted) status('VOICEVOX preview');
  } catch (err) { if (!own.signal.aborted) status('Preview failed: ' + err.message); }
};
updateControls();
el('port').disabled = el('reload').disabled = true;
(async () => {
  try {
    const settings = (await chrome.storage.local.get('vvSettings')).vvSettings || {};
    for (const key of fields.filter(key => key !== 'speaker' && key !== 'port')) if (settings[key] !== undefined) el(key).value = settings[key];
    el('port').value = String(settings.port) === '50022' ? '50022' : '50021';
    el('pauseMedia').checked = settings.pauseMedia === true;
    preferredSpeaker = String(settings.speaker ?? 3);
    initializing = false;
    el('port').disabled = el('reload').disabled = false;
    await speakers(preferredSpeaker);
  } catch (err) {
    initializing = false;
    el('port').disabled = el('reload').disabled = false;
    updateControls();
    status('設定取得失敗 / Settings load failed: ' + err.message);
  }
})();

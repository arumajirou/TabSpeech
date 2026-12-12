// VOICEVOXは固定のループバックAPIのみを使用する。
function vvBase(port) {
  return String(port) === '50022' ? 'http://127.0.0.1:50022' : 'http://127.0.0.1:50021';
}
function vvNumber(value, fallback, min, max) {
  const n = Number(value ?? fallback);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}
function vvChunks(text) {
  const chunks = [];
  let offset = 0, part = '';
  for (const ch of text) {
    part += ch;
    const first = chunks.length === 0;
    const limit = first ? 64 : 160;
    if ('。！？!?\n'.includes(ch) || (first && part.length >= 24 && '、，, '.includes(ch)) || part.length >= limit) {
      if (part.trim()) chunks.push({text:part,index:offset});
      offset += part.length;
      part = '';
    }
  }
  if (part.trim()) chunks.push({text:part,index:offset});
  return chunks;
}
async function vvFetch(path, options = {}, signal, port) {
  const timeout = AbortSignal.timeout(60000);
  const response = await fetch(vvBase(port) + path,{...options,signal:signal ? AbortSignal.any([signal,timeout]) : timeout,redirect:'error',credentials:'omit'});
  if (!response.ok) throw new Error('VOICEVOX_HTTP_' + response.status);
  return response;
}
async function vvWave(text, settings, signal) {
  const speaker = vvNumber(settings.speaker,3,0,2147483647);
  if (!Number.isInteger(speaker)) throw new Error('INVALID_SPEAKER');
  const q = await vvFetch('/audio_query?' + new URLSearchParams({text,speaker}),{method:'POST'},signal,settings.port);
  const query = await q.json();
  query.speedScale = vvNumber(settings.speed,1,0.5,2);
  query.pitchScale = vvNumber(settings.pitch,0,-0.15,0.15);
  query.intonationScale = vvNumber(settings.intonation,1,0,2);
  // 音量は再生時に一度だけ適用し、合成済みの音声にも反映できるようにする。
  query.volumeScale = 1;
  const result = await vvFetch('/synthesis?' + new URLSearchParams({speaker}),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(query)},signal,settings.port);
  return result.blob();
}
// 合成は常に1件ずつ。再生中は次の1件だけを保持する。
async function* vvWaves(chunks, synth) {
  const prepare = chunk => Promise.resolve().then(() => synth(chunk)).then(
    value => ({value}), error => ({error, failed:true}));
  let pending = chunks.length ? prepare(chunks[0]) : null;
  for (let i = 0; i < chunks.length; i++) {
    const result = await pending;
    if (result.failed) throw result.error;
    pending = i + 1 < chunks.length ? prepare(chunks[i + 1]) : null;
    yield {chunk:chunks[i], blob:result.value};
  }
}
function vvPauseMedia(id, signal) {
  return new Promise((resolve,reject) => {
    const port = chrome.runtime.connect({name:'vv-media'});
    const finish = ok => {
      clearTimeout(timer);
      signal.removeEventListener('abort',cancel);
      try { port.disconnect(); } catch (_) {}
      if (ok) resolve(); else reject(new Error('MEDIA_PAUSE_FAILED'));
    };
    const cancel = () => finish(false);
    const timer = setTimeout(cancel,12000);
    port.onMessage.addListener(reply => finish(reply?.ok === true));
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; cancel(); });
    signal.addEventListener('abort',cancel,{once:true});
    if (signal.aborted) cancel(); else port.postMessage({id});
  });
}
if (typeof StartSpeech === 'function') {
  let job;
  chrome.runtime.onMessage.addListener((request,sender) => {
    if (request?.type !== 'VVSetVolume' || request.target !== 'offscreen' || sender.id !== chrome.runtime.id || sender.tab || !job || request.id !== job.id || !job.isVoicevox) return;
    job.volume = vvNumber(request.volume,1,0,1);
    if (job.audio) job.audio.volume = job.volume;
  });
  const originalStop = StopSpeech;
  StopSpeech = () => {
    if (job) {
      job.abort.abort();
      job.audio?.pause();
      job = undefined;
    }
    originalStop();
  };
  PauseSpeech = () => {
    if (job) { job.paused = true; job.audio?.pause(); }
    speechSynthesis.pause();
  };
  ResumeSpeech = () => {
    if (job) {
      job.paused = false;
      const audio = job.audio;
      audio?.play().catch(() => audio.dispatchEvent(new Event('error')));
    }
    speechSynthesis.resume();
  };
  StartSpeech = (tabId,text,setting) => {
    StopSpeech();
    const j = {abort:new AbortController(),paused:false,audio:null,id:setting.id,isVoicevox:setting.vv?.engine === 'voicevox',volume:vvNumber(setting.vv?.volume,1,0,1)};
    job = j;
    currentSpeechTabId = tabId;
    const active = () => job === j && !j.abort.signal.aborted;
    const send = (type,extra = {}) => active() && chrome.runtime.sendMessage({type,tabId,id:setting.id,...extra}).catch(() => {});
    const wait = async () => {
      while (active() && j.paused) await new Promise(resolve => setTimeout(resolve,100));
      if (!active()) throw new Error('CANCELLED');
    };
    const run = async () => {
      const vv = setting.vv || {};
      if (vv.engine !== 'voicevox') {
        if (vv.pauseMedia === true) await vvPauseMedia(setting.id,j.abort.signal);
        await wait();
        speakWhenVoicesReady(async () => {
          try {
            await wait();
            const u = new SpeechSynthesisUtterance(text);
            ApplyVoiceSetting(u,setting);
            u.onboundary = e => send('OnBoundary',{charIndex:e.charIndex,event:{}});
            u.onend = () => send('EndSpeech');
            u.onerror = () => send('EndSpeech',{error:'WEB_SPEECH_FAILED'});
            speechSynthesis.speak(u);
          } catch (_) { send('EndSpeech',{error:'WEB_SPEECH_FAILED'}); }
        });
        return;
      }
      let first = true;
      const begin = performance.now();
      let firstSynthesisMs = 0;
      for await (const {chunk,blob} of vvWaves(vvChunks(text), async chunk => {
        await wait();
        return vvWave(chunk.text,vv,j.abort.signal);
      })) {
        await wait();
        const isFirst = first;
        let mediaMs = 0;
        if (first) {
          firstSynthesisMs = performance.now() - begin;
          const mediaStart = performance.now();
          if (vv.pauseMedia === true) await vvPauseMedia(setting.id,j.abort.signal);
          mediaMs = performance.now() - mediaStart;
        }
        first = false;
        await wait();
        const url = URL.createObjectURL(blob);
        try {
          const audio = new Audio(url);
          audio.volume = j.volume;
          j.audio = audio;
          await new Promise((resolve,reject) => {
            let reported = false;
            audio.onplaying = () => {
              if (reported) return;
              reported = true;
              const metrics = isFirst ? {firstSynthesisMs:Math.round(firstSynthesisMs),mediaMs:Math.round(mediaMs),offscreenMs:Math.round(performance.now()-begin)} : undefined;
              send('OnBoundary',{charIndex:chunk.index,event:{},metrics});
            };
            const cancel = () => reject(new Error('CANCELLED'));
            j.abort.signal.addEventListener('abort',cancel,{once:true});
            const cleanup = () => j.abort.signal.removeEventListener('abort',cancel);
            audio.onended = () => { cleanup(); resolve(); };
            audio.onerror = () => { cleanup(); reject(new Error('AUDIO_FAILED')); };
            audio.play().catch(err => { cleanup(); reject(err); });
          });
        } finally {
          j.audio?.pause();
          j.audio = null;
          URL.revokeObjectURL(url);
        }
      }
      send('EndSpeech');
    };
    run().catch(err => {
      send('EndSpeech',{error:/^VOICEVOX_HTTP_\d{3}$/.test(err.message) ? err.message : err.message === 'MEDIA_PAUSE_FAILED' ? err.message : 'SPEECH_FAILED'});
      j.abort.abort();
    });
  };
}

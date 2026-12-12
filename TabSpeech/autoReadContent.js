// 回答の追記を監視する。確定済み位置より前が変わった場合は安全停止する。
class AutoReadCursor {
  constructor() { this.sent = ''; this.previous = ''; this.finished = false; }
  update(text, complete = false, flush = false) {
    if (this.finished) return [];
    if (typeof text !== 'string' || text.length > 24000 || !text.startsWith(this.sent)) throw new Error('AUTO_TEXT_CHANGED_OR_LIMIT');
    let stable = text.length;
    if (!complete) {
      stable = 0;
      while (stable < this.previous.length && stable < text.length && this.previous[stable] === text[stable]) stable++;
    }
    this.previous = text;
    const ready = text.slice(this.sent.length, stable);
    const boundaries = [...text.slice(this.sent.length).matchAll(/[。！？!?](?:[」』】）)]*)|\.(?=\s|$)|\n/g)].filter(m => m.index + m[0].length <= ready.length);
    const end = complete || flush ? ready.length : boundaries.length ? boundaries.at(-1).index + boundaries.at(-1)[0].length : 0;
    if (!end) { if (complete) this.finished = true; return []; }
    const part = ready.slice(0, end);
    const chunks = [];
    let offset = 0;
    while (offset < part.length) {
      let limit = Math.min(part.length, offset + 1600);
      if (limit < part.length) {
        const cut = Math.max(part.lastIndexOf('。', limit - 1), part.lastIndexOf('\n', limit - 1), part.lastIndexOf(' ', limit - 1));
        if (cut >= offset) limit = cut + 1;
        else if (/^[\uD800-\uDBFF]$/.test(part[limit - 1])) limit--;
      }
      const chunk = part.slice(offset, limit).trim();
      if (chunk) chunks.push(chunk);
      offset = limit;
    }
    this.sent += part;
    if (complete) this.finished = true;
    return chunks;
  }
}
// 新UIでは送信前の回答IDと末尾位置を基準に、新しい回答だけを選ぶ。
function autoFreshResponse(entries, oldIds, anchor) {
  const index = anchor ? entries.findIndex(e => e.id === anchor) : -1;
  if (anchor && index < 0) return null;
  const fresh = entries.slice(index + 1).filter(e => e.modern && e.visible !== false && e.id && !oldIds.has(e.id));
  return fresh.length === 1 ? fresh[0] : null;
}
if (typeof module !== 'undefined' && module.exports) module.exports = {AutoReadCursor,autoFreshResponse};
if (typeof document !== 'undefined' && typeof chrome !== 'undefined') (() => {
  // 初期対応はChatGPTのみ。未認識のDOMからページ全体を読むことはない。
  const key = 'vvAutoReadChatGPT';
  const modernSelector = '[data-chatgpt-assistant-response]';
  const selector = '[data-message-author-role][data-message-id],' + modernSelector;
  const nodes = () => [...document.querySelectorAll(selector)].filter(n => !n.parentElement?.closest(selector));
  const modern = node => node.matches(modernSelector);
  const role = node => modern(node) ? 'assistant' : node.getAttribute('data-message-author-role');
  const id = node => node?.getAttribute('data-message-id') || node?.querySelector('[data-chatgpt-selection-message-id]')?.getAttribute('data-chatgpt-selection-message-id') || node?.querySelector('[data-dil-message-id]')?.getAttribute('data-dil-message-id') || null;
  const inputSelector = '#prompt-textarea,[role="textbox"][contenteditable="true"]';
  const visible = n => !!n?.getClientRects().length && !n.closest('details,[hidden],[aria-hidden="true"]');
  const buttonMatches = (button, pattern) => [button.getAttribute('aria-label'),button.getAttribute('title')].some(v => v && pattern.test(v.trim()));
  const isGenerating = () => [...document.querySelectorAll('button')].some(b => visible(b) && !b.disabled && (b.matches('[data-testid="stop-button"],[data-testid="stop-streaming-button"]') || buttonMatches(b,/^(stop generating|stop responding|stop response|生成を停止(?:する)?|回答を停止(?:する)?|応答を停止(?:する)?)$/i)));
  const latestUser = list => list.filter(n => role(n) === 'user').at(-1);
  let enabled = false, port, turn, timer, scheduled, draft, pending = [], busy = null;
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.vvAutoRevision = 'dom-v4';
  button.title = 'TabSpeech auto-read dom-v4';
  button.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483647;background:#303030;color:white;border:1px solid #888;border-radius:8px;padding:8px 12px;font:14px sans-serif;';
  document.body.append(button);
  const label = suffix => { const text = 'TabSpeech 自動読み上げ: ' + (enabled ? 'ON' : 'OFF') + (suffix ? ' (' + suffix + ')' : ''); if (button.textContent !== text) button.textContent = text; };
  function cancel(notify = true, keepDraft = false) {
    const token = turn?.token;
    turn = undefined; if (!keepDraft) draft = undefined; pending = []; busy = null;
    clearInterval(timer); timer = undefined;
    clearTimeout(scheduled); scheduled = undefined;
    if (notify && token && port) { try { port.postMessage({type:'cancel',token}); } catch (_) {} }
    label();
  }
  function connect() {
    if (port) return;
    const own = chrome.runtime.connect({name:'vv-auto-chatgpt'});
    port = own;
    own.onMessage.addListener(message => {
      if (port !== own) return;
      if (message.type === 'cancel') {
        if (message.token === (turn?.token ?? null)) cancel(false);
        return;
      }
      if (message.type === 'ready' && message.token === turn?.token) {
        turn.ready = true;
        turn.heartbeat = Date.now();
        pump();
        return;
      }
      if (message.type !== 'result' || message.token !== turn?.token || message.seq !== busy) return;
      busy = null;
      if (!message.ok) { cancel(); label('停止: ' + (message.error || 'FAILED')); return; }
      pump();
    });
    own.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (port !== own) return;
      port = undefined;
      if (!turn) { label(); return; }
      if (turn.seq === 0) {
        turn.ready = false; turn.armSentAt = 0;
        label('再接続待ち');
      } else {
        // 再生済みか不明な断片を再送しない。次の回答は新しい接続を使う。
        cancel(false,true); label('接続切断・次の回答待ち');
      }
    });
  }
  function ensureConnection() {
    if (!turn || (port && turn.ready)) return;
    const now = Date.now();
    if (port && turn.armSentAt && now-turn.armSentAt < 5000) return;
    if (turn.attempts >= 3) { cancel(false,true); label('停止: 再接続上限'); return; }
    if (port && turn.armSentAt) { const stale = port; port = undefined; try { stale.disconnect(); } catch (_) {} }
    if (now-turn.lastAttempt < 1000) return;
    turn.attempts++; turn.lastAttempt = now; turn.armSentAt = now;
    try { connect(); port.postMessage({type:'arm',token:turn.token}); }
    catch (err) {
      port = undefined; turn.armSentAt = 0;
      if (/context invalidated/i.test(err.message || '')) { cancel(false); label('ページ再読み込みが必要'); }
      else label('再接続待ち');
    }
  }
  function pump() {
    if (!turn || busy !== null || !port || !turn.ready) return;
    if (!pending.length) { if (turn.cursor.finished) cancel(true,true); return; }
    const text = pending.shift();
    busy = ++turn.seq;
    try { port.postMessage({type:'segment',token:turn.token,seq:busy,text}); }
    catch (_) { cancel(false); }
  }
  function extract(node) {
    let roots = modern(node) ? [...node.querySelectorAll('[data-response-body] [data-dil-response]')] : [...node.querySelectorAll('.markdown')];
    if (modern(node) && !roots.length) roots = [...node.querySelectorAll('[data-response-body] [data-markdown-text-style]')];
    roots = roots.filter(n => visible(n) && !roots.some(other => other !== n && other.contains(n)));
    return roots.map(root => {
      const copy = root.cloneNode(true);
      copy.querySelectorAll('pre,code,button,svg,details,[hidden],[aria-hidden="true"],[role="button"],iframe').forEach(n => n.remove());
      copy.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,blockquote,tr,br').forEach(n => n.append('\n'));
      return copy.textContent;
    }).join('\n').replace(/[ \t\r]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{2,}/g,'\n').trim();
  }
  function snapshot() {
    const list = nodes();
    return {route:location.pathname,userBefore:id(latestUser(list)),anchor:id(list.filter(n => role(n) === 'assistant' && visible(n)).at(-1)),oldIds:new Set(list.map(id).filter(Boolean)),at:Date.now()};
  }
  function arm(baseline = snapshot()) {
    if (!enabled || document.visibilityState !== 'visible') return;
    if (turn && !turn.assistant && Date.now()-turn.armedAt < 750) return;
    cancel();
    try {
      turn = {token:crypto.randomUUID(),seq:0,route:baseline.route,userBefore:baseline.userBefore,user:null,assistant:null,anchor:baseline.anchor,oldIds:baseline.oldIds,cursor:new AutoReadCursor(),until:Date.now()+300000,lastText:'',changedAt:Date.now(),sawGenerating:false,lastScan:0,armedAt:Date.now(),heartbeat:Date.now(),ready:false,attempts:0,lastAttempt:0,armSentAt:0};
      timer = setInterval(scan,250);
      label('送信検知・回答待ち');
      ensureConnection();
    } catch (err) { cancel(false); label('停止: 起動失敗'); console.warn('TabSpeech auto arm failed',err.name); }
  }
  function scan() {
    if (!turn) return;
    if (Date.now()-turn.lastScan < 200) return;
    turn.lastScan = Date.now();
    if (!enabled || Date.now() > turn.until) { cancel(true,true); return; }
    if (location.pathname !== turn.route) {
      if (turn.route === '/' && /^\/c\/[^/]+$/.test(location.pathname)) turn.route = location.pathname;
      else { cancel(); return; }
    }
    ensureConnection();
    if (!turn) return;
    if (port && turn.ready && Date.now()-turn.heartbeat >= 10000) {
      turn.heartbeat = Date.now();
      try { port.postMessage({type:'heartbeat',token:turn.token}); } catch (_) { cancel(false); return; }
    }
    if (turn.cursor.finished) { pump(); return; }
    const list = nodes();
    const user = latestUser(list);
    const candidate = autoFreshResponse(list.filter(n => role(n) === 'assistant').map(node => ({node,id:id(node),modern:modern(node),visible:visible(node)})),turn.oldIds,turn.anchor);
    let assistant = turn.assistant ? list.find(n => role(n) === 'assistant' && id(n) === turn.assistant && visible(n)) : candidate?.node;
    if (!assistant && !turn.assistant && user && id(user) && id(user) !== turn.userBefore) {
      if (turn.user && turn.user !== id(user)) { cancel(); return; }
      turn.user = id(user);
      assistant = list.slice(list.indexOf(user)+1).filter(n => !modern(n) && role(n) === 'assistant' && id(n) && !turn.oldIds.has(id(n))).at(-1);
    }
    if (!assistant) { label(turn.assistant ? '回答再表示待ち' : '新規回答待ち'); pump(); return; }
    if (turn.assistant && turn.assistant !== id(assistant)) { cancel(); return; }
    turn.assistant = id(assistant);
    const text = extract(assistant);
    if (!text) { label('回答本文待ち'); pump(); return; }
    const generating = isGenerating();
    if (generating) turn.sawGenerating = true;
    if (text !== turn.lastText) { turn.changedAt = Date.now(); turn.lastText = text; }
    const copy = assistant.closest('article,[data-testid^="conversation-turn-"]')?.querySelector('[data-testid="copy-turn-action-button"]');
    const complete = !generating && !!copy && Date.now()-turn.changedAt >= 750;
    // 過去回答の読み上げを避けるため、生成中の信号または新規回答の完了信号が必須。
    if (!modern(assistant) && !turn.sawGenerating && !complete) { label('生成状態待ち'); return; }
    // 新UIでは停止ボタンの識別子が不明でも新規回答の安定文を読む。末尾は無更新時に送るが完了とはみなさない。
    const flush = modern(assistant) && !generating && Date.now()-turn.changedAt >= 3000;
    try {
      pending.push(...turn.cursor.update(text,complete,flush));
      if (pending.length > 32 || pending.reduce((n,s)=>n+s.length,0)>16000) throw new Error('AUTO_QUEUE_LIMIT');
      if (pending.length || busy !== null) label('読み上げ');
      else label('回答追記待ち');
      pump();
    } catch (_) { cancel(); label('停止: 回答変更/上限'); }
  }
  // 実際の送信操作以降の新しいユーザー発言と回答だけを対象にする。
  window.addEventListener('click',event => {
    const b = event.target.closest?.('button');
    if (!event.isTrusted || !b || b.disabled) return;
    const form = b.closest('form');
    if (b.matches('[data-testid="send-button"]') || buttonMatches(b,/^(send|send message|send prompt|送信|送信する|メッセージを送信(?:する)?)$/i) || (b.type === 'submit' && form?.querySelector(inputSelector))) arm();
  },true);
  window.addEventListener('keydown',event => {
    if (event.isTrusted && event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && !event.isComposing && event.target.closest?.(inputSelector)) arm();
  },true);
  window.addEventListener('submit',event=>{ if (event.isTrusted && event.target.querySelector?.(inputSelector)) arm(); },true);
  // 入力操作を捕捉できても送信イベントが届かないUIのため、同一会話内の新規回答を補助検知する。
  window.addEventListener('input',event=>{
    if (!enabled || (turn && !turn.assistant) || !event.isTrusted || !event.target.closest?.(inputSelector) || document.hidden) return;
    if (!draft || draft.route !== location.pathname || Date.now()-draft.at > 120000) draft = snapshot();
    else draft.at = Date.now();
  },true);
  function detectDraftResponse() {
    if (!draft || !enabled || document.hidden) return;
    if (draft.route !== location.pathname || Date.now()-draft.at > 120000) { draft = undefined; return; }
    // 既存回答をアンカーにできない場合は、明示的な送信イベントを必須とする。
    if (!draft.anchor) return;
    const entries = nodes().filter(n => role(n) === 'assistant' && visible(n)).map(node=>({node,id:id(node),modern:modern(node)}));
    if (autoFreshResponse(entries,draft.oldIds,draft.anchor)) arm(draft);
  }
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) draft = undefined; else { detectDraftResponse(); if (turn) scan(); } });
  const observer = new MutationObserver(()=>{
    if ((turn || draft) && !scheduled) scheduled = setTimeout(()=>{ scheduled = undefined; detectDraftResponse(); if (turn) scan(); },250);
  });
  observer.observe(document.body,{childList:true,characterData:true,subtree:true});
  button.onclick = async event => { if (event.isTrusted) await chrome.storage.local.set({[key]:!enabled}); };
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area === 'local' && key in changes) { enabled = changes[key].newValue === true; if (!enabled) cancel(); label(); }
  });
  chrome.storage.local.get(key).then(settings=>{ enabled = settings[key] === true; label(); }).catch(()=>label('設定失敗'));
  label();
})();

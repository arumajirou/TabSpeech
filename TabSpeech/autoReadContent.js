// 回答の追記を監視する。確定済み位置より前が変わった場合は安全停止する。
class AutoReadCursor {
  constructor() { this.sent = ''; this.previous = ''; this.finished = false; }
  update(text, complete = false) {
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
    const end = complete ? ready.length : boundaries.length ? boundaries.at(-1).index + boundaries.at(-1)[0].length : 0;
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
if (typeof module !== 'undefined' && module.exports) module.exports = {AutoReadCursor};
if (typeof document !== 'undefined' && typeof chrome !== 'undefined') (() => {
  // 初期対応はChatGPTのみ。未認識のDOMからページ全体を読むことはない。
  const key = 'vvAutoReadChatGPT';
  const selector = '[data-message-author-role][data-message-id]';
  const nodes = () => [...document.querySelectorAll(selector)];
  const role = node => node.getAttribute('data-message-author-role');
  const id = node => node.getAttribute('data-message-id');
  const latestUser = list => list.filter(n => role(n) === 'user').at(-1);
  let enabled = false, port, turn, timer, scheduled, pending = [], busy = null;
  const button = document.createElement('button');
  button.type = 'button';
  button.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483647;background:#303030;color:white;border:1px solid #888;border-radius:8px;padding:8px 12px;font:14px sans-serif;';
  document.body.append(button);
  const label = suffix => { const text = 'TabSpeech 自動読み上げ: ' + (enabled ? 'ON' : 'OFF') + (suffix ? ' (' + suffix + ')' : ''); if (button.textContent !== text) button.textContent = text; };
  function cancel(notify = true) {
    const token = turn?.token;
    turn = undefined; pending = []; busy = null;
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
      if (message.type === 'cancel') { cancel(false); return; }
      if (message.type !== 'result' || message.token !== turn?.token || message.seq !== busy) return;
      busy = null;
      if (!message.ok) { cancel(); label('停止: ' + (message.error || 'FAILED')); return; }
      pump();
    });
    own.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (port === own) { port = undefined; cancel(false); }
    });
  }
  function pump() {
    if (!turn || busy !== null || !port) return;
    if (!pending.length) { if (turn.cursor.finished) cancel(); return; }
    const text = pending.shift();
    busy = ++turn.seq;
    try { port.postMessage({type:'segment',token:turn.token,seq:busy,text}); }
    catch (_) { cancel(false); }
  }
  function extract(node) {
    const roots = [...node.querySelectorAll('.markdown')].filter(n => !n.closest('details,[hidden],[aria-hidden="true"]') && n.getClientRects().length);
    if (roots.length !== 1) return '';
    const copy = roots[0].cloneNode(true);
    copy.querySelectorAll('pre,code,button,svg,details,[hidden],[aria-hidden="true"]').forEach(n => n.remove());
    copy.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,blockquote,tr,br').forEach(n => n.append('\n'));
    return copy.textContent.replace(/[ \t\r]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{2,}/g,'\n').trim();
  }
  function arm() {
    if (!enabled || document.visibilityState !== 'visible') return;
    cancel();
    try {
      connect();
      const list = nodes();
      turn = {token:crypto.randomUUID(),seq:0,route:location.pathname,userBefore:id(latestUser(list) || document.body),user:null,assistant:null,oldIds:new Set(list.map(id)),cursor:new AutoReadCursor(),until:Date.now()+300000,lastText:'',changedAt:Date.now(),sawGenerating:false,lastScan:0};
      port.postMessage({type:'arm',token:turn.token});
      timer = setInterval(scan,250);
      label('待機');
    } catch (_) { cancel(false); }
  }
  function scan() {
    if (!turn) return;
    if (Date.now()-turn.lastScan < 200) return;
    turn.lastScan = Date.now();
    if (!enabled || document.visibilityState !== 'visible' || Date.now() > turn.until) { cancel(); return; }
    if (location.pathname !== turn.route) {
      if (turn.route === '/' && /^\/c\/[^/]+$/.test(location.pathname)) turn.route = location.pathname;
      else { cancel(); return; }
    }
    if (turn.cursor.finished) { pump(); return; }
    const list = nodes();
    const user = latestUser(list);
    if (!user || id(user) === turn.userBefore) return;
    if (turn.user && turn.user !== id(user)) { cancel(); return; }
    turn.user = id(user);
    const assistant = list.slice(list.indexOf(user)+1).filter(n => role(n) === 'assistant' && !turn.oldIds.has(id(n))).at(-1);
    if (!assistant) { if (turn.assistant) cancel(); return; }
    if (turn.assistant && turn.assistant !== id(assistant)) { cancel(); return; }
    turn.assistant = id(assistant);
    const text = extract(assistant);
    if (!text) { if (turn.cursor.sent) cancel(); return; }
    const generating = [...document.querySelectorAll('button[data-testid="stop-button"],button[data-testid="stop-streaming-button"]')].some(n => n.getClientRects().length && !n.disabled);
    if (generating) turn.sawGenerating = true;
    if (text !== turn.lastText) { turn.changedAt = Date.now(); turn.lastText = text; }
    const copy = assistant.closest('article,[data-testid^="conversation-turn-"]')?.querySelector('[data-testid="copy-turn-action-button"]');
    const complete = !generating && !!copy && Date.now()-turn.changedAt >= 750;
    // 過去回答の読み上げを避けるため、生成中の信号または新規回答の完了信号が必須。
    if (!turn.sawGenerating && !complete) return;
    try {
      pending.push(...turn.cursor.update(text,complete));
      if (pending.length > 32 || pending.reduce((n,s)=>n+s.length,0)>16000) throw new Error('AUTO_QUEUE_LIMIT');
      if (pending.length || busy !== null) label('読み上げ');
      pump();
    } catch (_) { cancel(); label('停止: 回答変更/上限'); }
  }
  // 実際の送信操作以降の新しいユーザー発言と回答だけを対象にする。
  document.addEventListener('click',event => {
    if (event.isTrusted && event.target.closest?.('button[data-testid="send-button"]')) arm();
  },true);
  document.addEventListener('keydown',event => {
    if (event.isTrusted && event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && !event.isComposing && event.target.closest?.('#prompt-textarea')) arm();
  },true);
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) cancel(); });
  const observer = new MutationObserver(()=>{
    if (turn && !scheduled) scheduled = setTimeout(()=>{ scheduled = undefined; scan(); },250);
  });
  observer.observe(document.body,{childList:true,characterData:true,subtree:true});
  button.onclick = async event => { if (event.isTrusted) await chrome.storage.local.set({[key]:!enabled}); };
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area === 'local' && key in changes) { enabled = changes[key].newValue === true; if (!enabled) cancel(); label(); }
  });
  chrome.storage.local.get(key).then(settings=>{ enabled = settings[key] === true; label(); }).catch(()=>label('設定失敗'));
  label();
})();

// 手動読み上げを維持し、自動発話は同じ排他キューに追加する。
importScripts('voicevoxBackground.js');
const autoPorts = new Map();
let autoOrder = 0;
const autoKey = 'vvAutoReadChatGPT';
const autoOrigin = url => { try { return ['https://chatgpt.com','https://chat.openai.com'].includes(new URL(url).origin); } catch (_) { return false; } };
function autoReply(record,message) { try { record.port.postMessage(message); } catch (_) {} }
function autoCancelAll(except, through = Infinity) {
  for (const record of autoPorts.values()) {
    if (record === except || (through !== Infinity && (!record.token || record.order > through))) continue;
    const token = record.token;
    record.token = null;
    autoReply(record,{type:'cancel',token});
  }
}
// 手動発話は本文取得後、有効な要求IDの確認を済ませてから自動発話を取り消す。
vvBeforeManualStart = async () => autoCancelAll();
const autoManualStop = RunStopSpeech;
RunStopSpeech = (...args) => { autoCancelAll(); return autoManualStop(...args); };
OnBoundaryEventHandler = request => vvSerial(async()=>{
  const active = await vvActive();
  if (!active || active.id !== request.id || active.tabId !== request.tabId) return;
  if (!active.autoOwner) vvOriginalBoundary(request);
  if (request.metrics) {
    const vvLastTiming = {...request.metrics,totalMs:Date.now()-active.startedAt};
    await chrome.storage.session.set({vvLastTiming});
    console.info('TabSpeech latency', vvLastTiming);
  }
});
EndSpeechEventHandler = request => vvSerial(async()=>{
  const active = await vvActive();
  if (!active || active.id !== request.id || active.tabId !== request.tabId) return;
  await vvClose();
  if (active.autoOwner) {
    const record = autoPorts.get(active.autoOwner);
    if (request.error) await vvBadge(request.error);
    if (record) autoReply(record,{type:'result',token:active.autoToken,seq:active.autoSeq,ok:!request.error,error:request.error});
    return;
  }
  if (request.error) {
    chromeTabsSendMessageWrap(active.tabId,{type:'StopSpeech'});
    await vvBadge(request.error);
  } else chromeTabsSendMessageWrap(active.tabId,{type:'Speech_OnEnd',event:{}});
});
function autoClose(record,token) {
  return vvSerial(async()=>{
    const active = await vvActive();
    if (active?.autoOwner === record.owner && (!token || active.autoToken === token)) await vvClose();
  });
}
chrome.runtime.onConnect.addListener(port=>{
  if (port.name !== 'vv-auto-chatgpt') return;
  const sender = port.sender;
  if (sender?.frameId !== 0 || !Number.isInteger(sender?.tab?.id) || !autoOrigin(sender.url)) { port.disconnect(); return; }
  const record = {port,owner:crypto.randomUUID(),tabId:sender.tab.id,token:null,lastSeq:0,authorized:false,order:0};
  autoPorts.set(record.owner,record);
  port.onDisconnect.addListener(()=>{
    record.token = null; autoPorts.delete(record.owner); autoClose(record);
  });
  port.onMessage.addListener(message=>{
    if (!message || typeof message.token !== 'string' || message.token.length !== 36) return;
    if (message.type === 'arm') {
      const prior = record.token;
      record.token = message.token; record.lastSeq = 0; record.authorized = false; record.order = ++autoOrder;
      if (prior) autoClose(record,prior);
      vvSerial(async()=>{
        if (record.token !== message.token) return;
        try {
          const tab = await chrome.tabs.get(record.tabId);
          if (record.token !== message.token) return;
          record.authorized = tab.active && autoOrigin(tab.url);
        } catch (_) {}
        if (record.token === message.token) autoReply(record,{type:'ready',token:message.token});
      });
      return;
    }
    if (message.type === 'cancel') {
      if (record.token === message.token) record.token = null;
      autoClose(record,message.token); return;
    }
    if (message.type !== 'segment' || !Number.isInteger(message.seq) || typeof message.text !== 'string' || !message.text.trim() || message.text.length > 1600) return;
    vvSerial(async()=>{
      const fail = error => autoReply(record,{type:'result',token:message.token,seq:message.seq,ok:false,error});
      if (record.token !== message.token || message.seq !== record.lastSeq+1) { fail('AUTO_CANCELLED'); return; }
      try {
        const settings = await chrome.storage.local.get([autoKey,'vvSettings']);
        const tab = await chrome.tabs.get(record.tabId);
        const first = record.lastSeq === 0;
        if (record.token !== message.token || settings[autoKey] !== true || settings.vvSettings?.engine !== 'voicevox' || !autoOrigin(tab.url) || (first && !record.authorized && !tab.active)) { fail('AUTO_NOT_ALLOWED'); return; }
        const previous = await vvActive();
        if (record.token !== message.token) { fail('AUTO_CANCELLED'); return; }
        if (!first && previous) { fail('AUTO_BUSY'); return; }
        if (first) {
          // 新規発話のみが割り込み可能。以前のキューと遅延した手動要求は復活させない。
          // 古い発話要求が遅れて処理されても、新しい準備中の要求は取り消さない。
          autoCancelAll(record,record.order);
          await chrome.storage.session.remove('vvManualRequest');
          vvKick = undefined;
          if (previous) {
            await vvClose();
            if (!previous.autoOwner) chromeTabsSendMessageWrap(previous.tabId,{type:'StopSpeech'});
          }
        }
        if (record.token !== message.token) { fail('AUTO_CANCELLED'); return; }
        record.lastSeq = message.seq;
        const id = crypto.randomUUID();
        await vvBadge('');
        await chrome.storage.session.set({vvActive:{id,tabId:record.tabId,startedAt:Date.now(),autoOwner:record.owner,autoToken:message.token,autoSeq:message.seq}});
        await setupOffscreenDocument(speechHtmlPath);
        await chrome.runtime.sendMessage({type:'StartSpeech',target:'offscreen',tabId:record.tabId,speechText:message.text,voiceSetting:{vv:settings.vvSettings,id}});
        if (first) await chrome.storage.session.set({vvAutoLastStart:{tabId:record.tabId,previousTabId:previous?.tabId ?? null,order:record.order,at:Date.now()}});
      } catch (_) {
        offScreenDocumentCreating = null;
        if ((await vvActive())?.autoOwner === record.owner) await vvClose();
        await vvBadge('AUTO_FAILED'); fail('AUTO_FAILED');
      }
    });
  });
});

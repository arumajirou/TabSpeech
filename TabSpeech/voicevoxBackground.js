// 既存の本文抽出・辞書・操作経路を維持し、発話の寿命だけを直列化する。
importScripts('background.js');
// 起動時の既存更新は待たず、本文推定に利用できるキャッシュだけを返す。
let vvSiteRefreshAt = Date.now();
let vvSiteRefresh;
GetSiteInfo = async () => {
  const cached = await chrome.storage.local.get(['siteInfo','siteInfoFetchMillisecond']);
  if (Date.now() - (cached.siteInfoFetchMillisecond || 0) > expireMillisecond &&
      Date.now() - vvSiteRefreshAt > 60000 && !vvSiteRefresh) {
    vvSiteRefreshAt = Date.now();
    vvSiteRefresh = UpdateSiteInfoAsync().catch(() => {}).finally(() => { vvSiteRefresh = undefined; });
  }
  return Array.isArray(cached.siteInfo) ? cached.siteInfo.filter(Boolean) : [];
};
let vvKick;
let vvBeforeManualStart = async () => {};
const vvOriginalStart = RunStartSpeech;
RunStartSpeech = (tabId,url,kickType) => {
  const token = crypto.randomUUID();
  const at = Date.now();
  return vvSerial(async () => {
    vvKick = {tabId,at};
    await chrome.storage.session.set({vvManualRequest:token});
    await vvOriginalStart(tabId,url,kickType,token);
  });
};
let vvQueue = Promise.resolve();
function vvSerial(task) {
  vvQueue = vvQueue.then(task).catch(err => {
    console.error('TabSpeech lifecycle', err.name);
    chrome.action.setBadgeText({text: 'ERR'});
  });
  return vvQueue;
}
async function vvActive() {
  return (await chrome.storage.session.get('vvActive')).vvActive;
}
async function vvClose() {
  if (await hasOffscreenDocument()) await chrome.offscreen.closeDocument();
  await chrome.storage.session.remove('vvActive');
}
async function vvBadge(error) {
  await chrome.action.setBadgeText({text: error ? 'ERR' : ''});
  await chrome.action.setTitle({title: error ? 'TabSpeech: ' + error : 'TabSpeech'});
}
SendStartSpeechEvent = (tabId, text, voiceSetting) => vvSerial(async () => {
  if (!Number.isInteger(tabId) || typeof text !== 'string' || !text.trim()) return;
  const token = (await chrome.storage.session.get('vvManualRequest')).vvManualRequest;
  if (!token || voiceSetting?.vvRequestId !== token) return;
  await vvBeforeManualStart();
  const previous = await vvActive();
  await vvClose();
  if (previous && previous.tabId !== tabId) chromeTabsSendMessageWrap(previous.tabId, {type:'StopSpeech'});
  const id = crypto.randomUUID();
  const vv = (await chrome.storage.local.get('vvSettings')).vvSettings || {};
  await vvBadge('');
  const startedAt = vvKick?.tabId === tabId ? vvKick.at : Date.now();
  vvKick = undefined;
  await chrome.storage.session.set({vvActive:{id, tabId, startedAt}});
  try {
    await setupOffscreenDocument(speechHtmlPath);
    await chrome.runtime.sendMessage({type:'StartSpeech',target:'offscreen',tabId,speechText:text,voiceSetting:{...voiceSetting,vv,id}});
  } catch (err) {
    offScreenDocumentCreating = null;
    await vvClose();
    chromeTabsSendMessageWrap(tabId, {type:'StopSpeech'});
    await vvBadge('OFFSCREEN_FAILED');
  }
});
RunStopSpeech = tabId => vvSerial(async () => {
  await chrome.storage.session.remove('vvManualRequest');
  const active = await vvActive();
  chromeTabsSendMessageWrap(tabId,{type:'StopSpeech'});
  if (active && active.tabId !== tabId) chromeTabsSendMessageWrap(active.tabId,{type:'StopSpeech'});
  await vvClose();
});
function vvControl(tabId, type) {
  return vvSerial(async () => {
    const active = await vvActive();
    chromeTabsSendMessageWrap(active ? active.tabId : tabId,{type});
    if (active && await hasOffscreenDocument()) await chrome.runtime.sendMessage({type,target:'offscreen'});
  });
}
RunPauseSpeech = tabId => vvControl(tabId,'PauseSpeech');
RunResumeSpeech = tabId => vvControl(tabId,'ResumeSpeech');
OnRemovedEventHandler = tabId => vvSerial(async () => {
  const active = await vvActive();
  if (active && active.tabId === tabId) await vvClose();
});
chrome.tabs.onRemoved.addListener(tabId => OnRemovedEventHandler(tabId));
const vvOriginalBoundary = OnBoundaryEventHandler;
OnBoundaryEventHandler = request => vvSerial(async () => {
  const active = await vvActive();
  if (active && active.id === request.id && active.tabId === request.tabId) {
    vvOriginalBoundary(request);
    if (request.metrics) {
      const vvLastTiming = {...request.metrics, totalMs:Date.now()-active.startedAt};
      await chrome.storage.session.set({vvLastTiming});
      console.info('TabSpeech latency', vvLastTiming);
    }
  }
});
EndSpeechEventHandler = request => vvSerial(async () => {
  const active = await vvActive();
  if (!active || active.id !== request.id || active.tabId !== request.tabId) return;
  // 終了通知より先に閉じ、繰り返し読み上げの新しい文書を誤って閉じない。
  await vvClose();
  if (request.error) {
    chromeTabsSendMessageWrap(active.tabId,{type:'StopSpeech'});
    await vvBadge(request.error);
  } else {
    chromeTabsSendMessageWrap(active.tabId,{type:'Speech_OnEnd',event:{}});
  }
});
// 保存したVOICEVOX音量を現在の発話へ反映する。発話IDで古い通知を除外する。
chrome.storage.onChanged.addListener((changes,area) => {
  if (area !== 'local' || !changes.vvSettings || changes.vvSettings.newValue?.volume === changes.vvSettings.oldValue?.volume) return;
  vvSerial(async () => {
    const active = await vvActive();
    if (!active || !await hasOffscreenDocument()) return;
    const settings = (await chrome.storage.local.get('vvSettings')).vvSettings || {};
    await chrome.runtime.sendMessage({type:'VVSetVolume',target:'offscreen',id:active.id,volume:settings.volume});
  });
});
// offscreenではruntimeメッセージだけを利用し、Native Messagingはworkerで実行する。
chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'vv-media' || port.sender?.url !== chrome.runtime.getURL(speechHtmlPath)) return;
  let used = false;
  port.onMessage.addListener(async request => {
    if (used) return;
    used = true;
    let reply = {ok:false};
    try {
      const active = await vvActive();
      if (active && active.id === request.id) {
        reply = await chrome.runtime.sendNativeMessage('org.tabspeech.media',{op:'pause'});
      }
    } catch (_) {}
    try { port.postMessage({ok:reply?.ok === true}); } catch (_) {}
  });
});

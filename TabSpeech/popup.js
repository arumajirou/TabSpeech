function localizeHtmlPage() {
  document.querySelectorAll("[data-i18n-text]").forEach(element => {
    const key = element.getAttribute("data-i18n-text");
    element.textContent = chrome.i18n.getMessage(key);
  });

  document.querySelectorAll("[data-i18n-value]").forEach(element => {
    const key = element.getAttribute("data-i18n-value");
    element.value = chrome.i18n.getMessage(key);
  });
}

function SendMessageToCurrentTab(message){
  chrome.tabs.query({currentWindow: true, active: true}, tabArray => {
    chrome.tabs.sendMessage(tabArray[0].id, message);
  });
}
function SendMessageToBackground(message){
  chrome.runtime.sendMessage(message);
}

var SendMessage = SendMessageToBackground;

function SpeechButtonClicked(){
  SendMessage({"type": "RunStartSpeech"});
}
function StopButtonClicked(){
  SendMessage({"type": "RunStopSpeech"});
}
function PauseButtonClicked(){
  SendMessage({"type": "RunPauseSpeech"});
}
function ResumeButtonClicked(){
  SendMessage({"type": "RunResumeSpeech"});
}
function RepeatModeSpeechButtonClicked(){
  SendMessage({"type": "KickSpeechRepeatMode"});
}
function OpenOptionsPageButtonClicked(){
  chrome.runtime.openOptionsPage();
}

document.getElementById("SpeechButton").onclick = SpeechButtonClicked;
document.getElementById("StopButton").onclick = StopButtonClicked;
document.getElementById("PauseButton").onclick = PauseButtonClicked;
document.getElementById("ResumeButton").onclick = ResumeButtonClicked;
document.getElementById("RepeatModeSpeechButton").onclick = RepeatModeSpeechButtonClicked;
document.getElementById("OpenOptionsPage").onclick = OpenOptionsPageButtonClicked;

localizeHtmlPage();

// ポップアップ内で音量を保存するため、別タブへの移動が不要。
(() => {
  const slider = document.getElementById('vvVolume');
  const value = document.getElementById('vvVolumeValue');
  const status = document.getElementById('vvVolumeStatus');
  const display = () => { value.textContent = Math.round(Number(slider.value)*100) + '%'; };
  slider.oninput = display;
  slider.onchange = async () => {
    slider.disabled = true;
    try {
      const settings = (await chrome.storage.local.get('vvSettings')).vvSettings || {};
      await chrome.storage.local.set({vvSettings:{...settings,volume:slider.value}});
      status.textContent = '保存しました / Saved';
    } catch (_) { status.textContent = '保存失敗 / Save failed'; }
    finally { slider.disabled = false; }
  };
  chrome.storage.local.get('vvSettings').then(data => {
    const n = Number(data.vvSettings?.volume ?? 1);
    slider.value = String(Number.isFinite(n) ? Math.max(0,Math.min(1,n)) : 1);
    display();
    slider.disabled = false;
  }).catch(() => { status.textContent = '設定取得失敗 / Load failed'; });
})();

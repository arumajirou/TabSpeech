# VOICEVOX / MPRIS 開発版

対象は Linux の Chrome 系ブラウザ (Manifest V3) です。従来の Web Speech API は既定のままです。VOICEVOX Engine は別途起動し、127.0.0.1:50021 で待ち受けてください。公開ネットワークへのポート開放は不要です。

1. `chrome://extensions` (Edge は `edge://extensions`) のデベロッパーモードを有効にし、このリポジトリの `TabSpeech/` を読み込む。既存ストア版は競合を避けるため一時的に無効化する。
2. 表示された拡張 ID を確認し、`python3 native_host/install.py chrome EXTENSION_ID` を実行する。Chromium は `chromium`、Edge は `edge` を指定する。sudo は不要。別内容の既存ファイルは上書きしない。
3. 拡張の設定で VOICEVOX を選び、話者を取得・選択して試聴する。動画停止を ON にし、保存する。元の設定画面へのリンクから従来のスクロール等の設定が可能。
4. Edge など別ブラウザで動画を再生し、本文の読み上げを開始する。最初の音声の合成が成功した後、MPRIS の Playing 状態の許可ブラウザを Pause し、確認してから発話する。失敗時は発話を止め、拡張アイコンに ERR を表示する。

動画の自動再開は行わない。MPRIS に公開されていないタブやメディアは停止できない。複数動画を公開するかはブラウザ次第。ハイライト更新は文または最大160 UTF-16文字程度の区切りの開始時であり、文字単位の時刻同期ではない。次の1区切りを先読みする（合成同時実行は1件、初回は最大64 UTF-16文字程度）。SiteInfoはキャッシュ優先で外部取得を待たない。Service Workerのコンソールで chrome.storage.session.get('vvLastTiming') を実行すると初回合成・動画停止・offscreen開始から再生・開始要求から再生通知までの概算ミリ秒を確認できる。音声キャッシュ・自動再開、全4言語の新規文言対応、Safari等の検証は未実施。新規設定は日本語・英語併記。読み上げ本文はローカルVOICEVOXへ渡される。VOICEVOXの各キャラクターの利用規約を確認すること。

## ローカル検証

```sh
node --test tests/voicevox.test.cjs
python3 -m unittest discover -s tests -p 'test_*.py'
```

実ブラウザ E2E は別途、選択読み上げ・長文・停止・中断・再開・繰り返し・タブ閉鎖・エンジン停止・ホスト未登録・Edge動画停止・従来Web Speechの各ケースを確認する。

## 復旧

拡張を無効化して元のストア版を再有効化する。インストール時に出力された Native Messaging manifest と専用 host.py は他の登録が利用していないことと内容を確認してから個別に削除する。VOICEVOX、OS、GPUドライバは変更しない。

## 0.26.2 CPU検証用エンジン

既存50021を維持したまま、別途起動した50022を設定画面で選択できる。接続先は127.0.0.1の50021または50022のみ。話者一覧を再取得し、試聴後に保存する。この段階では通常合成のみで、逐次PCM再生は未実装。

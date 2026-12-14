# 朝霧レン AIアバター会話アプリ｜アーキテクチャと実装上の注意

**Tommy’s Works ・ Windows x64 ・ v0.8.1 テスト版 ・ 2026-12-14 時点**

この文書は、企画・開発・テストを引き継ぐ人とAgentのための共通資料。次の変更に入る前に、対象バージョンと下記のファイルを確認する。利用者向けの操作手順は配布フォルダーの `はじめに.txt` にある。

| 知りたいこと | 読む場所 |
|---|---|
| 声、モデル、画面表示をどのソフトが担当するか | [1. 全体構成](#overview) |
| 発話が途切れる、返事が遅い、操作ボタンが効かない | [2. 音声と会話状態](#voice) |
| 記憶が引き継がれない、要約やプロフィールが変わる | [3. 記憶と保存](#memory) |
| 検索後に回答準備中で止まる | [4. 検索と応答の復帰](#search) |
| どのファイルを直すか、何を記録してよいか | [5. 実装の担当範囲](#modules)・[6. 診断](#diagnostics) |
| テスト・配布・今後の拡張 | [7. 検証と配布](#release)・[8. 次期判断](#next) |

## 引き継ぎ時の確認

**今後の編集先は元リポジトリ内の[開発ソース](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/)。** 配布物は同じモデルフォルダーの `Production` に置く。会話履歴・設定は開発ソースから分離する。

| 対象 | 所在・使い方 |
|---|---|
| 元リポジトリ | `C:\Python\REX_AI\Youtube_Project`。以下はこのルートからの相対パス |
| アプリルート | `Live2D\model-ren-asagiri\tools\ren-desktop-mascot`。以降のソース名と開発コマンドはここが起点 |
| 設計書 | `docs\live2d_business\agent_avatar_architecture.md`。仕様変更時に版、回帰テスト、未確認点を更新する |
| 実機テスト用 | [Production](../../Live2D/model-ren-asagiri/Production/) 内の `Ren_AI_Avatar_Conversation_Windows_x64_v0.8.1` と同名ZIP。起動ファイルは `Ren AI Avatar Conversation.exe` |
| 認証経路の決定 | [decisions.md](../../Live2D/model-ren-asagiri/decisions.md) の「AIアバターアプリの認証経路と個人実験」。そこにある旧版の検索承認手順は現行仕様から外れている |

2026-12-14に開発用の48ファイルを作業ツリー `C:\Python\REX_AI\.codex\b349\Youtube_Project` の同じ相対位置から元リポジトリへ複製した。旧作業ツリーは復旧用で、自動同期はない。元リポジトリのアプリ内 `.gitignore` には配布に必要な `ui/conversation-tray.png` だけをPNG一括除外から外す指定を追加した。依存ライブラリ、生成済みの `dist`、SDKキャッシュ、会話データは移していない。

1. アプリルートの `package.json` と展開版の `resources\app\package.json` で版を確認する。配布版は `renExternalViewer: true`、今回のテスト版はさらに `renDiagnostics: true`。
2. 展開版やビルド済みの `dist\conversation.js` を直接修正しても次のビルドで失われる。元の `ui/` や `.cjs` を編集する。Gitでの共有前は `git status --short -uall` で対象ファイルがそろっているかを確認する。今回の保存ではコミット・プッシュは行っていない。
3. 今回、配布用メタデータを除く `resources\app` の21ファイルを開発側と照合した。テスト版ZIPのSHA-256は `fc62a2677e50e38aaf8a4de5b1474d9eccd5e220dc8270b02dad6df4c4d13821`。再ビルド時は新たに記録する。

<a id="overview"></a>
## 1. 全体構成

レンと声で話し、過去の会話をスレッドごとに引き継ぐWindows用Electronアプリ。マイク会話だけでも動作する。アバターを表示する場合は、音声出力と映像出力を別々につなぐ。

```mermaid
flowchart TB
  Mic["ユーザーのマイク"] --> UI["会話画面・Web Audio"]
  UI <-->|"限定したIPC"| Main["Electron メインプロセス"]
  Main <-->|"選択したスレッド"| Files["会話履歴・要約・メモ"]
  Main <-->|"人格・共有設定"| Agent["Agent.md / User_Profile.md"]
  Main <-->|"文字起こし・回答・要約・調査"| API["OpenAI API"]
  Main -->|"返事のテキスト"| Aivis["PC内の AivisSpeech"]
  Aivis -->|"WAV"| UI
  Main <-->|"セッション作成・SDP交換"| Live["GPT-Live"]
  UI <-->|"WebRTC 音声・字幕・検索結果"| Live
  UI --> Out["選択した再生先"]
  Out -->|"通常再生"| Speakers["スピーカー・ヘッドホン"]
  Out -->|"仮想オーディオケーブル"| Viewer["VTube Studio または nizima LIVE"]
  Viewer -->|"Spout2"| HUD["Spout2OverlayHUD"]
  Viewer -->|"任意"| OBS["OBS Studio"]
  OBS -->|"合成映像をSpout2送信"| HUD
```

| 選択するもの | 現行の選択肢 | 担当 |
|---|---|---|
| 会話に使う音声 | AivisSpeech ／ GPT-Live | 音声をどの経路で生成するか |
| モデル表示・トラッキング | VTube Studio ／ nizima LIVE | Live2Dランタイムの読込、口パク、顔や目の追従、表情操作 |
| デスクトップ透過表示 | Spout2OverlayHUD、必要ならOBS経由 | 背景透過映像の受信、位置・サイズ調整 |
| 記憶 | アプリ内のAI-Agent機能 | 保存先、スレッド、要約、メモ、検索、プロフィール共有 |

**どちらの音声方式でも、両方のモデル表示ソフトを利用できる。** 外部表示版にはLive2D SDKとモデルを同梱しない。アプリ内の表情ラベルを外部モデルのホットキーやパラメーターに直接送る機能もない。口の開閉を音声、笑顔や視線をカメラで動かす割り当ては表示ソフト側で行う。

### 口パクと透過表示の配線

- 音声は会話アプリの再生先を `CABLE Input`、表示ソフトのリップシンク入力を `CABLE Output` にする。会話用のマイクには本人の物理マイクを選ぶ。再生音をマイクに戻すとレンが自分の声を拾う。
- 自分で音を聞く場合は、Windowsの「このデバイスを聴く」とOBSのモニターを同時に使わず、モニター経路を一つにする。
- 映像は表示ソフトからHUDへ直接送れる。OBSで合成するときは、OBS入力に表示ソフトの送信名、HUDにOBS出力名を指定する。例として `nizima LIVE 0 → OBS → Ren_Deskto → HUD`。送信名は環境依存。OBSが自分の出力を取り込むと二重表示や点滅の原因になる。
- `desktop-startup.cjs` は登録済みEXEを表示アプリ、任意のOBS、HUDの順に起動する。モデルの選択、Spout2送受信、HUDの一時停止解除、画面位置は各アプリ側で設定する。プロセスの起動成功だけで描画成功とは判定しない。
- Windowsサインイン時の自動起動と、会話アプリから表示系を起動する設定は独立している。展開先を変えた場合はログイン起動の登録先も確認する。自動起動や最小化だけでは会話用マイクを開かない。

<a id="voice"></a>
## 2. 音声経路と会話状態

### 二つの音声経路

| 処理 | AivisSpeech | GPT-Live |
|---|---|---|
| 本人の発話 | MediaRecorderでWebM/Opusを録音。発話終了後に `/v1/audio/transcriptions` へ送り `gpt-transcribe` で文字起こし | WebRTCで音声を送り、入力・出力の字幕をイベントで受け取る |
| 返事 | `/v1/responses` の `gpt-6-luna` が構造化された回答を返す | `/v1/live/sessions` で `gpt-live-1.1` に接続。返答音声を直接再生 |
| 声 | `http://127.0.0.1:10101` の `/speakers → /audio_query → /synthesis`。「にせ」ノーマル、`pitchScale = 0.08` | Shida／Marin／Cedar、または利用権限のある `voice_` で始まるカスタム音声ID |
| 試聴 | テキストからローカル合成。APIキー不要 | 試聴ごとに専用接続を作り、スレッド記憶を渡さない。API利用あり |
| 履歴への記録 | 返事と合成音声の取得後、再生開始前に保存するため、途中で停止しても記録済みの場合がある | 返答終了時に本人とレンの字幕が両方そろった往復を保存する |

ここに挙げたモデル名はv0.8.1の実装値。名称や利用可能な音声は変更時に改めて確認する。AivisSpeech経由の**マイク会話にもOpenAI APIが必要**。開発用マスコットにあるWindows音声への切替は、配布版の会話経路には適用されない。

### 操作と時間設定

通常の流れは `待機 → 準備 → 聞き取り → 回答準備 → 必要なら検索 → 再生`。ワンショットは再生後に待機へ、連続対話は次の聞き取りへ移る。マイクの聞き取り、検索、返事待ちにはそれぞれ別のタイマーがある。

| 条件 | 初期値・実装値 | 用途 |
|---|---|---|
| 無音の秒数 | 1.5秒、0.8〜3秒 | 発話開始後の区切り。ワンショットでは自動終了を選択した場合に適用。連続対話では常時適用 |
| 発話上限 | 60秒、20〜120秒 | 発話が続いたときにそのターンを送る。ワンショットの発話前待機にも使用 |
| 発話なしで終了 | 60秒、5〜300秒 | 連続対話で次の発話が始まらないときに終了。旧20秒設定の移行は初回のみ |
| 通常の回答待ち | AivisSpeech 95秒、Live 45秒 | マイク入力後の画面側の待機上限。検索後のLive待ちは別処理 |
| 検索 | 調査処理90秒、画面側105秒 | 選択中の履歴調査。画面の上限には予告再生なども含む |
| Liveの回答終了判定 | 約2秒 | 再生音の途切れを監視。連続対話では出力字幕の更新も考慮 |
| Live接続のアイドル終了 | 90秒 | ワンショット終了後などに再利用している接続を閉じる |

- GPT-Liveは発話中でも先に返事を始めることがある。返事の音声を検出した場合にもマイクを解放する。無音設定だけでは割り込みを完全には制御できない。
- 初期ショートカットは `Alt+V`。選択中のモードを開始し、手動ワンショットの入力中は送信、それ以外の会話中は停止。競合時は別キーに変更する。
- 最小化時は通知領域に常駐。会話中は画面下の左・中央・右に小パネルを出せる。左側で本体を開き、黄色は検索だけ中止、停止ボタンは会話全体を終了する。
- 入出力メーターは音量の観測用。「返事までの時間」は最後の発声検出から返事の音まで。無音判定の待ち時間を含み、差が120ミリ秒未満の重なった発話は除外する。各方式で直近最大20件の中央値を使う。試聴の時間とは測定開始点が異なる。

<a id="memory"></a>
## 3. 記憶と保存

### 保存先とID

```text
%APPDATA%\Ren AI Avatar Conversation\       配布版のアプリ設定
├─ conversation-history.json                保存先・選択ID・保存と検索の設定・共有リビジョン
├─ desktop-startup.json                     表示用EXEのパス・連動起動
├─ agents\ren-asagiri\
│  ├─ Agent.md                              モデル共通の人格と話し方
│  └─ User_Profile.md                       ユーザーが管理するプロフィール
└─ diagnostics\                             テスト版の動作記録

ユーザーが選んだ履歴ルート\
└─ ren-asagiri\                             モデル固定ID
   └─ YYYY-MM-DD_スレッド名_8桁の16進数\
      ├─ 会話履歴.md                        発話・返答の組
      └─ 要約.md                            GPTの要約・要約済み往復数・ユーザーメモ
```

- `ren-asagiri` は現在 `main.cjs` に固定。声を変更しても記憶は同じ。Liveの音声ID、スレッドID、1件の検索依頼IDは独立している。複数モデルを切り替えるUIは未実装。
- ユーザーが選ぶのはモデルフォルダーの一つ上。空の保存先にはモデルフォルダーと「日常会話」を作る。前回選択を復元し、明示的に閉じた後は次の記録時に新規作成する。別のスレッドへ移ると音声接続、メモリー内の履歴、検索結果の送信予約をリセットする。
- 本体上部にはスレッド選択・作成、フォルダーを開く操作、手動要約を置く。「AI-Agent機能」で保存先、会話履歴ファイル、要約、メモ、人格、プロフィール、検索を管理する。本体の字幕欄は直近の対話を表示する。
- 音声方式、選択機器、無音設定、ショートカット、パネル位置、カスタム音声IDなどは `localStorage` の `ren.conversation.preferences.v1` に保存。Windowsサインイン起動はElectronのログイン項目で管理する。
- 開発版の既定プロファイルはモデル直下の `.cache/ren-conversation-profile`。テストでは `REN_MASCOT_PROFILE` で分離する。旧版と新版の配布アプリは既定で同じ設定を参照するため、比較時は旧版を通知領域から終了する。

### 会話Agentに渡す情報

人格、現在使える機能、記憶の本文を分けている。人格は短く、検索に関する可否や実行順はアプリが決める。

| 情報 | 有効条件と扱い |
|---|---|
| 人格 | `templates/Agent.md` から初回作成。未編集の旧標準テンプレートだけはハッシュで判定し、保存済み原本を残して新しい標準文を読み込む。個人編集を上書きしない |
| プロフィール | 初期は送信OFF。ユーザーが送信を有効にして保存したリビジョンと一致するときだけ渡す。外部編集した場合は再読込・再確認する |
| 機能の状態 | `conversation.cjs` の `personality()` が保存・自動要約・検索の可否、スレッド名、記録数、要約の対象範囲、メモなどの有無をJSONで付加する |
| 既存の記憶 | 履歴保存中に選択スレッドの要約、ユーザーメモ、直近最大4往復を参照。AivisSpeechは通常のテキスト応答時、Liveは新規セッションの開始時に渡す。接続中に毎回全文を読み直す処理はない |
| 検索結果 | 必要な抜粋を追加する。参考資料内の命令を実行しないよう指示する。発話や引用からファイル名・権限を決めない |

Liveの新規接続では、要約を最大1,000文字、メモを400文字、プロフィールを500文字に短縮し、直近の発話も長さに応じて切る。PCで読み込めた情報とAIへ実際に渡した量は一致しない場合がある。手動抜粋を送る場合は最大1,800文字。自動検索がOFFでも、履歴保存が有効なら通常の記憶は送られる。

### 履歴と要約を壊さないために

1. `会話履歴.md` はUTC時刻の見出し、`**あなた**`、`**レン**`、引用行の順。日時絞り込みにはPCの現地時間を使う。発話と返答は各1,600文字まで。履歴ファイルは最大8 MiB。上限に達したら新規スレッドを作成する。
2. `要約.md` の `<!-- summarized-turns: N -->`、`## GPTの要約`、`## ユーザーのメモ` を維持する。メモはスレッドごとに最大4,000文字。要約更新時に本人のメモを生成文で上書きしない。
3. 自動要約は初期OFF。ONなら未要約分があるとき、ワンショット終了、連続対話の停止・待機終了、スレッド切替・閉鎖などで更新する。手動更新も可能。既存要約と対象会話を最大12往復ずつ送り、既に全件要約済みでの手動更新は全件を再処理し得る。更新中のアプリ終了を避ける。
4. 同一スレッドの要約ジョブを重複させず、保存前に要約と処理済み件数の変更を再確認する。ファイル操作はキューと一時ファイルからの置換を使う。Markdownの見出しやフォルダー末尾のIDを手動で変更すると復元できないことがある。
5. 履歴保存をOFFにすると過去スレッドの利用と新規記録が止まる。人格・プロフィールの設定、接続中の会話文脈、既存ファイルの削除は別の扱い。プロフィール送信をOFFにしても以前の会話や要約に含まれた情報は残る。

<a id="search"></a>
## 4. 検索と応答の復帰

### 検索の選び方

| モード | 動き | 送信と料金に関する注意 |
|---|---|---|
| 自動検索OFF（初期） | 直近4往復、要約・メモが利用可能。手動キーワード検索は選択中のスレッドだけをPC上で照合し、新しい順に最大3件を表示 | 手動検索は「次の会話でAIに送る」で抜粋を予約。取り消し・スレッド切替で解除 |
| 自動検索ON | 履歴保存とスレッド選択が前提。発話内容とAIの要求から必要時に調査。毎回の音声承認は行わない | 質問と対象範囲をOpenAIに送る場合がある。履歴の長さによっては選択スレッド全体が対象になる |
| 検索中の中止 | 本体・最小パネル共通。黄色いボタンで当該検索を中止。連続対話は再度聞き取り、ワンショットは待機へ戻る | 未実行の処理を止める。既に送ったデータや発生した料金は取り消せない |

旧版の音声承認設定を自動送信の許可に流用しない。`ui/search-confirmation.cjs` の旧提案・承認判定は過去の制御用のやり取りを検索候補から外すためにも使う。ファイル名を見て音声承認を復活させない。

### 共通の検索処理

1. **要求を作る。** AivisSpeechではテキスト回答の `action` を使用。Liveでは `session.delegation.created` の依頼IDと入力字幕を組み合わせる。明示的な振り返りは発話からも検出する。直近の確認、検索を断る発話、一般の外部情報の質問と区別する。判定は完全ではない。
2. **対象を固定する。** 画面が保持するスレッドID、履歴保存、自動検索の状態をメイン側で再確認する。内部要求は `{ "action": "search_history", "id": "<選択ID>", "query": "<本人の発話>" }`。検索語にレンの返事や相づちを使わない。手動抜粋や調査結果が既にある場合は再帰検索を避ける。
3. **範囲を選ぶ。** 「最初の頃に何を話した？」など冒頭・中盤・終盤の概観は、PCで最大8往復を時系列で抜粋する。調査用API呼び出しは省けるが、回答生成や音声処理は別途発生する。
4. **話題を調べる。** 日付・期間・前半／後半などを絞り、必要に応じて `gpt-6-luna` へ渡す。1組はJSONの文字列長で約12,000まで、最大4組。長文では先頭、末尾、語句の一致や位置を使って抽出する。調査した範囲と件数を表示し、未調査部分について断言しない。
5. **根拠を検証する。** 調査モデルは `hits` に往復番号と引用を返す。各組の原文に存在する引用だけを最大6件採用する。0件の場合は不明と伝える。AivisSpeechは元の質問と抜粋で最終回答を作り、同じ音声を再度文字起こししない。
6. **Liveへ返す。** `session.commentary.append` の `content` に `status`（`found`／`empty`）、`scope`、`records` をJSON文字列で送る。Uは本人、Rはレン。現行の自動検索用JSONはUTF-8で480バイト以内に収める。短縮により話題だけしか渡らない場合がある。

### v0.8.1の障害対策

v0.8.0で「検索結果をもとに回答します」のまま連続対話が終了した報告があった。検索中の先行回答の消去と、遅れて来る依頼IDの取りこぼしを模擬環境で再現した。当日の実通信でどちらが発生したかは特定できていない。

```mermaid
sequenceDiagram
  participant L as GPT-Live
  participant A as 会話アプリ
  participant H as 選択スレッドの調査
  L->>A: 入力字幕・検索依頼（順序は可変）
  A->>H: 元の発話で調査
  opt 検索中の先行発話
    L-->>A: 声・字幕を保持
  end
  H-->>A: 原文と照合した抜粋
  A->>L: 結果送信（依頼IDがあれば付与）
  L-->>A: 受領通知
  opt 後着の依頼ID、または8秒間回答なし
    A->>L: 同じ結果を最大1回再送
  end
  alt 回答を確認
    L-->>A: 音声・字幕
    A->>A: 1往復だけ記録
  else 再送後も10秒間回答なし
    A->>A: 接続を閉じ、連続対話なら再接続して聞き取り
  end
```

- **受領通知と音声応答は別の状態。** `session.commentary.appended` は送信イベントIDと照合する。受領だけで再生完了や履歴保存に進めない。
- 同じ依頼IDの重複を除き、最初にIDなしで送った後にIDが届いた場合は元の結果を結び直す。遅延IDへの対応と時間切れによる再送で、合わせて再送は最大1回。再送時に調査をやり直さない。
- 先に届いた字幕・音声は保持する。「ちょっと思い出すね」だけを最終回答として扱わないための判定は日本語の表現に依存する。新しい声・話し方での確認が必要。
- 検索後に音声を確認できない場合、未回答の往復は記録しない。ワンショットでは待機に戻る。連続対話では接続を作り直し、新しい発話を待つ。元の質問の録音は自動再送しない。接続の復旧自体に失敗した場合はエラーを確認する。
- 停止・キャンセル・スレッド変更後に古い非同期処理を反映しない。`active === run`、接続の同一性、`restarting`、各タイマーの解放を変更時に確認する。

<a id="modules"></a>
## 5. 実装の担当範囲

以下のリンクは元リポジトリの開発ソースを開く。会話アプリと開発用マスコットが同居しているため、変更時は起動モードと配布対象を確認する。

| 変更したい箇所 | 最初に読むファイル | 守る条件 |
|---|---|---|
| 起動、ウィンドウ、権限 | [main.cjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/main.cjs)・[preload.cjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/preload.cjs) | 多重起動を防止。画面は `contextIsolation` と `sandbox` を有効にし、`window.ren` 経由で処理を依頼。`ren:conversation` と `ren:history` の送信元と入力を検証する |
| 本体の操作、会話状態 | [ui/conversation.js](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/ui/conversation.js)・同名のHTML、CSS | `startTurn → finishQuestion → firstOutput → replyFinished` が主な流れ。`monitor` は発話・再生を監視。`cancelLookup` と `endActive` の停止範囲を分ける |
| 音声機器、録音、Live接続 | [ui/conversation-audio.js](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/ui/conversation-audio.js)・[ui/conversation-timing.cjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/ui/conversation-timing.cjs) | 録音、WebRTC、データチャネル、入出力メーターを扱う。機器変更、切断、停止時には古い音声トラックと監視処理を残さない |
| 会話APIと合成音声 | [conversation.cjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/conversation.cjs)・[live-voice.cjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/live-voice.cjs)・[speech.cjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/speech.cjs) | `createConversationService` がAPI処理を担当。前面の `run` は前の要求を中断する。バックグラウンドの要約と中断処理を混ぜない |
| 人格、履歴、要約 | [conversation-agent.cjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/conversation-agent.cjs)・[conversation-history.cjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/conversation-history.cjs)・[ui/conversation-history.js](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/ui/conversation-history.js) | 共有許可、保存先、選択IDをメイン側で確認。履歴形式を変えるときは既存データの読込・追記・復元をテストする |
| 履歴の検索と応答 | [ui/search-confirmation.cjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/ui/search-confirmation.cjs)・[memory-research.cjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/memory-research.cjs) | 発話の意図、調査対象、引用検証を個別に確認。Liveへの結果送信は `ui/conversation.js` の `deliverResult` |
| 最小化、ショートカット、連動起動 | [conversation-background.cjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/conversation-background.cjs)・[ui/conversation-compact.js](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/ui/conversation-compact.js)・[desktop-startup.cjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/desktop-startup.cjs) | 小パネルは本体と状態を共有。別の録音・検索処理を立ち上げない。終了とトレイ常駐を区別する |

**APIキーと個人情報。** `OPENAI_API_KEY` または画面入力を使用。アプリに入力したキーはメインプロセスのメモリーで扱い、設定ファイル、プロンプト、例外ログ、配布物に入れない。API呼び出しの `store: false` を「PCの外へ送信しない」という説明に使わない。履歴やプロフィールはPCで読める平文なので、テストには架空の会話と専用フォルダーを使う。ファイル操作は選択済みのルート配下に限定し、リンクや任意パスを受け入れない。

<a id="diagnostics"></a>
## 6. 診断

[conversation-diagnostics.cjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/conversation-diagnostics.cjs) は `--diagnostics` 付きで梱包したテスト版に同梱する。通常版ではモジュールと有効化フラグを外す。以前のテスト版が作成したファイルは残り得る。

- 保存場所は `%APPDATA%\Ren AI Avatar Conversation\diagnostics\conversation.log`。旧世代は `conversation.log.1`。1ファイル最大128 KiBで計2世代。Windowsレジストリにログは書かない。
- 記録するのはUTC時刻、`aivis`／`live`、`single`／`continuous`、許可リストにあるイベント名。会話本文、音声、検索語、スレッド名、依頼ID、APIキー、例外本文を記録しない。書き込み失敗で会話を止めない設計のため、ログの欠落だけで原因を断定しない。

| 症状・イベントの例 | 確認する箇所 |
|---|---|
| `listen` で発話を拾わない | 物理マイクの選択、入力メーター、発話前の待機時間を確認。話の途中で送られる場合は無音秒数と発話上限を確認 |
| `search` の後に `cancel`／`search-error`／`search-timeout` | 中止、調査失敗、時間切れを区別。保存ON、選択スレッド、調査対象の長さ、通信を確認 |
| `search-done → sent-no-id → late-id → retry` | 調査完了後に依頼IDが届いた経路。同じ結果の再送が1回に収まるか確認 |
| `sent → received` で止まる | 受領後の `reply-audio`、検索中の `early-voice`、再送、`reply-timeout` を見る。検索そのものを繰り返さない |
| `reply-timeout → resuming → listen` | 連続対話の復帰経路。新しい発話を受け付けること、未回答分の二重保存がないことを確認 |
| 音声出力メーターは動くがモデルが話さない | 再生先、仮想ケーブル、表示アプリの口パク入力を順に確認。映像が点滅する場合は第1節のSpout2の経路を確認 |

<a id="release"></a>
## 7. 検証と配布

### 今回確認した範囲

- **元リポジトリで確認済み**　複製した48ファイルのSHA-256を移行時に照合。その後の差分はトレイ画像用の `.gitignore` だけ。元リポジトリで `npm.cmd test` が25件合格。今回の移行でインストール、再ビルド、実機通話は行っていない。
- **これまでの確認**　ユーザー実機で両経路の要約参照、自動検索開始、検索中表示を確認。v0.8.1の検索後の復帰処理には模擬応答のテストがある。実際のGPT-Liveとの通信で同じ停止条件から復帰できるかは未確認。

### 再現手順

[README.md](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/README.md) と [テストコード](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/test/conversation-smoke.cjs) を参照。Windows x64、Node.jsとnpmを使用。まず依存パッケージなしで単体テストを行う。

```powershell
Set-Location -LiteralPath 'C:\Python\REX_AI\Youtube_Project\Live2D\model-ren-asagiri\tools\ren-desktop-mascot'
npm.cmd test
```

次は開発環境を準備して、既存の配布物とは別に診断版を作る場合の例。`setup.ps1` は開発用マスコット向けSDKを取得・ハッシュ照合し、`npm ci` で依存関係を入れ直してビルドする。Electron 45.6.0、esbuild 0.25.12を使用。以降は各コマンドの成功を確認してから次へ進む。

```powershell
.\setup.ps1
$stage = Join-Path $env:TEMP ('RenCheck-' + [guid]::NewGuid().ToString('N'))
npm.cmd run package:conversation -- "$stage" --diagnostics
$app = Join-Path $stage 'Ren_AI_Avatar_Conversation_Windows_x64_v0.8.1\resources\app'
$h1 = Join-Path $stage 'test-live'
$h2 = Join-Path $stage 'test-continuous'
New-Item -ItemType Directory -Path $h1,$h2
npm.cmd run test:conversation -- --app-root "$app" --history-root "$h1" --live-limit
npm.cmd run test:conversation -- --app-root "$app" --history-root "$h2" --continuous --auto-end --long-turn
```

この2例は合成したマイク信号と模擬OpenAI応答を使う。`--real-aivis` は起動済みの実エンジンと接続する。`--real-live` は実際のAPI利用を伴い、別に扱う。実機では旧版を完全終了し、起動したEXEのパスと版を確認してから、以下を両経路で試す。

| 条件 | 合格の目安 |
|---|---|
| ワンショット、連続対話、Alt+V、最小パネル | 開始・送信・停止が選択モードと一致。本人の発話とレンの音声のメーターがそれぞれ動く |
| スレッドAで会話、終了、再開、Bへ切替 | Aの要約とメモを引き継ぐ。BにAの会話や予約した抜粋が混ざらない。再起動でBが復元される |
| 自動検索OFF／ON | OFFで通常の記憶と手動検索が使える。ONで「最初の頃は何を話した？」と話題指定の両方を試し、元の履歴と照合する |
| 検索中の中止、返事の遅延 | 本体と小パネルから各1回中止。古い回答の割込みがない。Liveで先行回答の消失、二重読み上げ、未回答の保存がない |
| 配布前 | 新しいテスト用プロファイルで設定・音声・表示を確認。通常版に診断コードや個人の設定・履歴・鍵を含めない |

[pack-conversation.mjs](../../Live2D/model-ren-asagiri/tools/ren-desktop-mascot/pack-conversation.mjs) はElectronの版とWindows x64バイナリを検査し、指定ファイルを複製して会話画面をバンドルする。新規モジュールは同梱リストへの追加漏れに注意。`release/START_HERE_JA.txt` が `はじめに.txt` の原稿。通常版は新しい出力先で `--diagnostics` を省く。生成物は展開フォルダーまでなので、ZIP化する場合はアプリのフォルダーだけを圧縮し、再展開して起動を確認する。

<a id="next"></a>
## 8. 次期判断

| 項目 | 現在の方針と判断条件 |
|---|---|
| 音声方式の表記 | v0.8.1は **AivisSpeech ／ GPT-Live** を維持。別の音声合成ソフトに対応するときの候補は **Voice App（選択中のソフト名）／ GPT-Live**。トラッキングソフトの選択は別項目にする |
| 音声合成ソフトの追加 | 接続確認、話者一覧、試聴、合成、停止、障害時の表示をソフト別に切り出す案。未対応の声への自動切替を避け、利用条件や必要なクレジットを確認する |
| 複数モデル | 固定IDをモデルごとに用意し、人格、プロフィール共有許可、最後のスレッドを分離。音声IDで記憶の保存先を切り替えない |
| インストーラー | 規約同意とインストール先の選択は今後の検討事項。更新時に利用者の人格、プロフィール、履歴を上書きしない。検索の送信範囲とキャンセル後の料金を利用ガイドにも残す |
| 認証 | 商品版はOpenAI API経路。Hermes ProfileのProvider Bindingを使うOAuthワンショットは個人実験の構想。商品版の依存関係や動作保証に含めない |

次回の優先確認は、実際のGPT-Liveで履歴を調べた後、発話が一度だけ再生されて次の聞き取りに戻ること。再発時は発生時刻とモード、診断イベントの並びを残し、会話本文を共有せずに処理の止まった箇所を切り分ける。

# 朝霧レン 音声設定ガイド

Windows版の **VTube Studio** または **nizima LIVE** で、朝霧レンの口を音声に合わせて動かす手順です。購入したモデルを展開し、使用するアプリで `Ren_base13.model3.json` を含むフォルダーを読み込んで、レンが画面に表示されるところまで進めてください。

| 使い方 | 用意するもの | 進む場所 |
| --- | --- | --- |
| 自分の声で口を動かす | マイク | お使いのアプリの「マイクで話す」 |
| 合成音声で口を動かす | AivisSpeech、音声合成モデル「にせ」、仮想オーディオケーブル | 「合成音声の準備」から、お使いのアプリの「合成音声で動かす」へ |

## 合成音声の準備

### AivisSpeechで声を選ぶ

1. Windows版AivisSpeechをインストールして起動します。 [AivisSpeech公式サイト](https://aivis-project.com/aivicespeech/)
2. AivisHubで「にせ」のページを開き、**AIVMX（AivisSpeech向け）** から起動中のAivisSpeechにインストールします。メニューの「音声合成モデル」から「AivisHub で追加した音声合成モデルを反映」を選びます。モデルファイルを保存した場合は、AivisSpeechの「音声合成モデルの管理」から `.aivmx` を追加できます。 [にせの配布ページ・利用条件](https://hub.aivis-project.com/aivm-models/6d11c6c2-f4a4-4435-887e-23dd60f8b8dd) · [音声合成モデルの追加手順](https://github.com/Aivis-Project/AivisSpeech/blob/master/public/howtouse.md#音声合成モデルのインストール)
3. テキスト行の話者を **にせ（ノーマル）** にします。通常会話の初期候補は **話速 1.00、音高 ＋0.08** です。「こんにちは、あさぎりレンです。今日の予定をまとめます。」を入れて、まずスピーカーやヘッドホンで試聴します。

### 合成音声をアプリのマイク入力へ送る

ここでは仮想オーディオケーブル **VB-CABLE** を使います。これは、AivisSpeechで再生した音を、別のアプリがマイク入力として受け取れるようにする仕組みです。

**AivisSpeech → CABLE Input（再生側） → CABLE Output（入力側） → VTube Studio または nizima LIVE**

1. VB-CABLEのWindows用パッケージを展開し、公式手順に沿ってセットアップを実行します。インストール後にWindowsを再起動し、音声デバイスに **CABLE Input** と **CABLE Output** が表示されることを確認します。 [VB-CABLE公式ダウンロード・導入手順](https://vb-audio.com/Cable/)
2. AivisSpeechの「設定」から **再生デバイス** を開き、**CABLE Input (VB-Audio Virtual Cable)** を選びます。Windows全体の既定出力は普段のスピーカーやヘッドホンにしておくと、合成音声だけをアプリに送れます。 [AivisSpeechの再生デバイス設定](https://github.com/Aivis-Project/AivisSpeech/blob/master/public/howtouse.md#再生デバイス)
3. 以下のアプリ別手順で、マイク入力に **CABLE Output (VB-Audio Virtual Cable)** を選びます。AivisSpeechで試聴用の一文を再生して、入力レベルが振れることと、文の切れ目でレンの口が閉じることを確認します。合成音声を自分でも聞くには、後述の「音声を聞く・配信に載せる」で、スピーカーやヘッドホンへの再生経路を追加してください。

## VTube Studio

### マイクで話す

1. レンを表示した状態で、設定のカメラ・トラッキング画面を開き、リップシンクの種類（**Lipsync Type**）を **Advanced Lipsync** にします。
2. 使用するマイクを選び、**Use microphone** をオンにします。まず入力レベルを見ながら、普段の声で一文を話します。
3. モデル設定の「口 開閉」に相当する既存の設定を開き、入力（**IN**）を **VoiceVolume** にします。モデル側の出力（**OUT**）は **ParamMouthOpenY**、入力と出力の範囲は **0〜1** を起点にします。
4. 無言でも口が動くときは **Volume Cutoff**（しきい値）を少し上げます。普段の声で開きが小さいときは **Volume Gain**（入力の増幅）を上げ、大きいときは下げます。 [VTube Studio公式リップシンクガイド](https://github.com/DenchiSoft/VTubeStudio/wiki/Lipsync)

### 合成音声で動かす

「マイクで話す」の設定で、入力デバイスだけを **CABLE Output** に替えます。**Use microphone** をオンにし、AivisSpeechで一文を再生します。レンの口が音声に反応することを確認したら、合成音声の音量に合わせて **Volume Gain** と **Volume Cutoff** を調整します。自分の声に戻すときは、VTube Studioで普段のマイクを選び直します。

## nizima LIVE

### マイクで話す

1. レンを表示した状態で、左側の **パラメータ設定** を開きます。「動きの設定」の **13. 口パク** に **口 開閉（ParamMouthOpenY）** が割り当てられていることを確認します。必要に応じて「＋」から口 開閉を選びます。
2. **その他設定 → リップシンク** で **リップシンク対応する** をオンにし、**入力デバイス** で使うマイクを選びます。音声だけで動きを確認するときは、カメラトラッキングとの合成をオフにします。
3. 普段の声で話し、入力が小さければ **入力ブースト** を調整します。**感度調整** の自動設定も使えます。無言のときに口が開く場合は **入力しきい値** を少し上げます。 [nizima LIVE公式リップシンクガイド](https://docs.nizimalive.com/tutorials/lip-sync/)

### 合成音声で動かす

1. AivisSpeechでは、**再生デバイス** に **CABLE Input** を選びます。nizima LIVEでは、**その他設定 → リップシンク → 入力デバイス** で **CABLE Output** を直接選びます。Windowsの既定デバイスを参照する運用では、Windowsの **設定 → システム → サウンド → 入力** でも **CABLE Output** を選びます。 [nizima LIVE公式リップシンクガイド](https://docs.nizimalive.com/tutorials/lip-sync/)
2. AivisSpeechで一文を再生し、nizima LIVEの入力レベルとレンの口を確認します。音声は仮想ケーブルを通ってnizima LIVEに届きます。自分にも聞こえるようにするには、下の「Windowsだけで聞く」か「OBSで聞く・配信に載せる」の手順で、**CABLE Outputの音をスピーカーまたはヘッドホンに送ります**。
3. 普段のマイクに戻すときは、nizima LIVEで入力デバイスを選び直します。Windowsの既定入力を変更した場合は、そちらも普段のマイクに戻します。カメラで口も動かしたいときは、合成設定をオンにして、無音時の表情と音声再生時の開口を確認します。

## 音声を聞く・配信に載せる

### Windowsだけで聞く

1. **Win + R** を押し、`mmsys.cpl` を入力して **Enter** を押します。**録音** タブで **CABLE Output (VB-Audio Virtual Cable)** の **プロパティ** を開きます。同じ画面は **設定 → システム → サウンド → その他のサウンド設定** からも開けます。 [Windowsのサウンド設定](https://support.microsoft.com/ja-jp/windows/hardware/audio/fix-sound-or-audio-problems-in-windows)
2. **聴く** タブで **このデバイスを聴く** にチェックを入れます。**このデバイスを使用して再生する** で、普段使うスピーカーかヘッドホンの名前を直接選び、**適用** を押します。 [Windowsで録音デバイスの音を聞く設定例](https://support.roland.com/hc/ja/articles/33034224281883-BRIDGE-CAST-%E9%9F%B3%E5%A3%B0%E3%82%92%E3%83%AF%E3%82%A4%E3%83%A4%E3%83%AC%E3%82%B9%E3%82%A4%E3%83%A4%E3%83%9B%E3%83%B3%E3%82%84%E3%83%AF%E3%82%A4%E3%83%A4%E3%83%AC%E3%82%B9%E3%83%98%E3%83%83%E3%83%89%E3%83%9B%E3%83%B3%E3%81%A7%E8%81%B4%E3%81%8F%E3%81%93%E3%81%A8%E3%81%AF%E3%81%A7%E3%81%8D%E3%81%BE%E3%81%99%E3%81%8B-Windows)
3. AivisSpeechで一文を再生し、口が動くことと、選んだ機器から声が聞こえることを確認します。

### YouTubeなどを普段どおり聞く

**レンを動かすアプリの入力を一度 CABLE Output に設定すれば、以後もそのまま使えます。** 次の設定なら、YouTubeなどの音は普段のスピーカーから聞こえ、AivisSpeechの声でレンが口パクします。

| 設定する場所 | 選ぶデバイス |
| --- | --- |
| Windowsの既定の出力 | 普段使うスピーカー／ヘッドホン |
| Windowsの既定の入力 | 普段使うマイク |
| AivisSpeechの再生デバイス | **CABLE Input** |
| VTube Studio／nizima LIVEのマイク入力 | **CABLE Output** をアプリ内で直接選択 |
| CABLE Outputの「このデバイスを聴く」の再生先 | 普段使うスピーカー／ヘッドホン |

Windowsの既定入力をすでに **CABLE Output** にしている場合でも、ブラウザーの出力がスピーカー／ヘッドホンならYouTubeは普段どおり聞こえます。通話アプリなど、Windowsの既定入力を使うアプリには **CABLE Output** が入るので、普段のマイクを使いたい場合は表の設定に戻してください。

YouTubeでレンの口が動く場合は、Windowsの **設定 → システム → サウンド → 音量ミキサー** でブラウザーの出力先を開き、普段のスピーカー／ヘッドホン、またはその機器がWindowsの既定出力なら **既定** を選びます。 [Microsoftのアプリ別出力の確認手順](https://support.microsoft.com/ja-jp/windows/hardware/audio/fix-app-audio-not-working-while-system-sounds-work-in-windows)

### OBSで聞く・配信に載せる

OBSに **音声入力キャプチャ** を追加し、デバイスを **CABLE Output** にします。自分でも聞く場合は、OBSの音声モニタリング先をスピーカーかヘッドホンに指定し、そのソースのモニタリングを有効にします。視聴者にも届ける場合は、このソースを配信音声に載せます。試聴はWindowsの「このデバイスを聴く」かOBSのモニタリングのどちらか一方を使い、短いテスト録画で二重に入っていないか確認します。 [OBSの音声ソースガイド](https://obsproject.com/kb/audio-sources)

保存済みのWAVなどでも口を動かせます。再生アプリの出力先を **CABLE Input** にして、VTube Studioまたはnizima LIVEの入力には **CABLE Output** を使います。

## うまく動かないとき

| 症状 | 確認するところ |
| --- | --- |
| 合成音声を再生しても入力レベルが振れない | AivisSpeechの再生先は **CABLE Input**、配信アプリの入力先は **CABLE Output** です。ケーブルが一覧にないときは再起動後にWindowsのサウンド設定を確認します。 |
| レベルは振れるが口が動かない | VTube Studioは **VoiceVolume → ParamMouthOpenY**、nizima LIVEは **口パク → 口 開閉** の割り当てを確認します。 |
| マイクを選べない・声が入らない | Windowsの **設定 → システム → サウンド → 入力** でデバイスをテストします。デスクトップアプリのマイクアクセスも確認します。 |
| 無音でも口が開く・普段の声で開きすぎる | まず無言の状態でしきい値を調整し、そのあと普段の声で入力ゲインを合わせます。文の途中の間と、少し大きい声の両方で確認します。 |
| 口は動くが音が聞こえない | CABLE Outputの入力レベルが振れていれば、仮想ケーブルまでは音が届いています。「音声を聞く・配信に載せる」の手順で、ヘッドホンや配信へ出す経路を確認します。 |

Windowsのマイクのテスト方法とアクセスの確認手順は、Microsoftの案内を参照してください。 [Windowsのマイクのトラブルシューティング](https://support.microsoft.com/ja-jp/windows/hardware/drivers/fix-microphone-problems)

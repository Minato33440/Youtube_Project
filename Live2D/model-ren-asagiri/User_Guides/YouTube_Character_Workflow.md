# 朝霧レン YouTube動画制作ガイド

Windowsで、朝霧レンを解説動画やナレーション動画に重ねる手順です。Filmoraで背景・レン・ナレーション・字幕を別トラックにすると、映像を差し替えても、残りの素材を使い回せます。

**先にナレーションを確定し、同じ音声ファイルを口パク・本編音声・字幕の基準にします。** MP3がすでにある場合は、そのまま使えます。これから合成する場合はWAVで保存しておくと、後からCubismでも使えます。

## 方法を選ぶ

| やりたいこと | 使う方法 |
| --- | --- |
| 合成音声で口パクさせ、普段の出力先で聞きながら撮る | **レンのWindowsビューア → OBS**。ビューアが使えて、OBSでモデル窓を取り込める環境向けです。 |
| VTube Studioの顔トラッキングや操作に合わせて収録する | **VTube Studio＋VB-CABLE → OBS**。VTube Studioを使っている方は、今の設定を活かせます。 |
| 発話や表情のタイミングを後から詰めて、透過素材を直接作る | **Cubism Editor → Filmora**。編集用の `.cmo3` を使用できる方が対象です。 |

## 1. ナレーションを先に作る

1. 台本を場面ごとに分け、収録または合成します。すでに話者入りの動画がある場合は、Filmoraの自動文字起こしで起こして、読み直した本文を合成用の台本にできます。AivisSpeechの準備は[朝霧レン 音声設定ガイド](./Audio_Setup_Guide.md)を参照してください。[Filmora公式 文字起こし](https://filmora.wondershare.jp/guide/stt-tts-srt.html)
2. 話す速さ、言い直し、文と文の間をここで整え、`01_導入.wav` のように場面番号を付けて保存します。既存のMP3も、音質や間が確認できたものを使います。
3. 口パクを作る段階では、声だけのファイルを再生します。BGMと効果音はFilmoraで別トラックに入れると、音楽に反応してレンの口が開くのを防げます。

## 2. レンの素材を作る

### Windowsビューアで音声ファイルを直接再生する

1. ビューアの「モデルを開く」でレンの `.model3.json` を選びます。「音声ファイル」でWAVかMP3（64 MiB以下）を選び、「再生」を押します。再生音は普段のスピーカーやヘッドホンから聞こえ、同じ音で口が開閉します。
2. 台詞の途中にある無音と、小さく話す箇所を聞きながら「口パク調整」を設定します。無音でも口が動くときはノイズフロアを上げ、話し始めの反応が弱いときは感度を少し上げます。
3. OBSの「ウィンドウキャプチャ」でレンのモデル窓を選びます。短く録画し、キャラクターの輪郭と背景がどう取り込まれるかを確認します。透過で取り込めたら、Filmora用にモデルの下へOBSの単色の「色ソース」を置きます。表示が崩れる場合は、単色の背景を全画面で表示し、その上にレンを重ねて「画面キャプチャ」で収録する方法があります。操作パネルや通知が映らない範囲に収めます。
4. 同期を合わせるため、収録にナレーションも入れます。OBSの「アプリケーション音声キャプチャ」でビューアの音が取れる場合は、その音源を使います。取れない場合は再生先の「音声出力キャプチャ」を使い、その間は他のアプリの再生を止めます。同じ音が「デスクトップ音声」にも入っている場合は、重複する方をミュートします。 [OBS公式 アプリケーション音声キャプチャ](https://obsproject.com/kb/application-audio-capture-guide/)

### VTube StudioとOBSで収録する

| 設定する場所 | 選ぶ項目 |
| --- | --- |
| MP3／WAVを再生するアプリの出力先 | `CABLE Input` |
| VTube Studioのリップシンク入力 | `CABLE Output` |
| OBSの「音声入力キャプチャ」 | `CABLE Output` |
| 試聴先 | 普段のヘッドホンまたはスピーカー |

1. 音声プレーヤーの出力先を、アプリ内の設定かWindowsの「音量ミキサー」で `CABLE Input` に変更します。Windows全体の既定入力・出力は、普段のマイクとスピーカーのままで進めます。 [Microsoft公式 Windowsのアプリ別出力設定](https://support.microsoft.com/ja-jp/windows/hardware/audio/fix-app-audio-not-working-while-system-sounds-work-in-windows)
2. VTube Studioでマイク入力を `CABLE Output` にし、レンの「口 開閉」に `VoiceVolume → ParamMouthOpenY` を割り当てます。まず合成音声だけで開閉を確認してから、顔の向き・まばたきなどのトラッキングを合わせます。 [VTube Studio公式 リップシンク](https://github.com/DenchiSoft/VTubeStudio/wiki/Lipsync)
3. OBSに「音声入力キャプチャ」を追加して `CABLE Output` を選びます。試聴もOBSにまとめる場合は、OBSの「モニタリングデバイス」を普段のヘッドホンなどにして、該当ソースの音声モニタリングを「モニターと出力」に設定します。Windowsの「このデバイスを聴く」で既に聞いている場合は、OBS側のモニタリングをオフのままにします。試聴は片方にまとめ、同じナレーションが「デスクトップ音声」にも入る場合は、収録には「音声入力キャプチャ」の音だけを使います。 [OBS公式 音声ミキサー](https://obsproject.com/kb/audio-mixer-guide) · [Windowsで試聴する手順](./Audio_Setup_Guide.md#windowsだけで聞く)
4. 映像はWindows版VTube Studio公式が案内する **Spout2**、またはOBSの「ゲームキャプチャ」で取り込みます。Spout2は対応するOBSプラグインを入れてVTube Studio側でも有効にします。VTube Studioの背景で「Color Picker Background」を選び、「Transparent in capture」をオンにすると、モデルを透過の状態でOBSへ渡せます。 [VTube Studio公式 OBS収録と透過](https://github.com/DenchiSoft/VTubeStudio/wiki/Recording-Streaming-with-OBS)
5. **Filmoraで背景を差し替える場合は、OBSでモデルの下に単色の「色ソース」を置いて収録**します。Spout2の透過はOBSに取り込む段階の機能です。通常のMP4にはOBSで合成した背景が入るため、Filmora側でクロマキーを使ってその色を抜きます。背景をOBSで確定できる動画なら、色ソースの代わりに本編の背景を置いた状態で収録できます。 [Filmora公式 クロマキー](https://filmora.wondershare.jp/guide/use-green-screen.html)

両方の録画方法で、キャラクターの位置、録画の解像度・フレームレート、音声ソースをOBSの専用シーンに揃えておくと、次の動画は音声ファイルの差し替えから始められます。録画開始後に一呼吸おいて音声を再生し、最後の閉口まで残します。OBSでMKV収録した素材は「ファイル → 録画の再多重化」からMP4にできます。 [OBS公式 録画ガイド](https://obsproject.com/kb/standard-recording-output-guide)

### Cubism Editorから透過素材を書き出す

1. 編集用の `.cmo3` を使える場合は、Cubism Editorでレンを開き、「まばたき・リップシンク設定」で「口 開閉」をリップシンクに割り当てます。アニメーションのタイムラインにモデルとWAVを置き、「アニメーション → 音声ファイルからリップシンクを生成」で口の開閉を作ります。
2. 生成された口の開閉キーフレームに合わせて、視線やうなずきを付けます。WAVの位置を移動したときは、リップシンクも再生成します。WAVを読み込めない場合は、Cubism公式が案内する16 bit・44.1 kHzのWAVを試します。 [Cubism公式 音声ファイルとリップシンク](https://docs.live2d.com/cubism-editor-manual/generating-scene-from-audio-file/)
3. 透過WebM、またはPRO版の透過MOV（QuickTime Animation）で短いテスト素材を書き出します。Filmoraに入れて明るい背景と暗い背景の上で透過と髪の縁を確認してから、本編を書き出します。透過を保持できるかは、使うFilmora環境で確認します。 [Cubism公式 画像・動画書き出し](https://docs.live2d.com/cubism-editor-manual/exporting-images/) · [Filmora公式 対応形式](https://filmora.wondershare.jp/tech-spec.html)

VTube Studio用の `.model3.json` 一式で作業する場合は、WindowsビューアかVTube Studioで収録する手順を使います。

## 3. Filmoraで合成し、字幕を付ける

1. 下から **背景 → レンの映像 → 字幕** の順に配置し、元のナレーションは独立した音声トラックに置きます。単色背景で収録した場合は、レンの映像にクロマキーを適用します。瞳・髪・衣装と近い色を避け、髪の先や襟に色残りや欠けが出ていないかを見ます。 [Filmora公式 クロマキー](https://filmora.wondershare.jp/guide/use-green-screen.html)
2. OBSで収録した場合は、録画の音声と元ナレーションの波形を拡大し、最初のはっきりした発話を合わせます。映像の口と音のタイミングを冒頭・中盤・末尾で確認してから、録画側の音声をミュートします。以降はレンの映像と元ナレーションを一緒にカットします。
3. 字幕は、編集後の**元ナレーションのトラック**からFilmoraの自動文字起こしで作ります。タイミング調整済みのSRTがあれば、そのSRTを読み込みます。台本を見ながら固有名詞と数字を直し、冒頭と末尾の字幕が編集後の音声に合っているか確認します。 [Filmora公式 STT・TTS・SRT](https://filmora.wondershare.jp/guide/stt-tts-srt.html)
4. 最後にBGMと効果音を追加し、声が聞き取れる音量に調整して、YouTube用のMP4を書き出します。

## 最初の10〜15秒で見るところ

- **音声**　試聴と録画の両方でナレーションが聞こえ、書き出した動画で声が二重になっていない。
- **口パク**　声の出始めで口が開き、文の切れ目と最後に閉じる。
- **合成**　Filmoraで明るい背景と暗い背景を入れ替え、髪先と襟の輪郭がきれいに見える。操作パネルやデスクトップの通知が映り込んでいない。
- **字幕**　固有名詞が台本と一致し、字幕の出入りが発話と合っている。

次回に備え、OBSのシーン、Filmoraの編集プロジェクト、元ナレーション、レンの収録素材を保存しておきます。台詞を差し替えるときは、その場面の音声・レンの素材・字幕をまとめて更新します。

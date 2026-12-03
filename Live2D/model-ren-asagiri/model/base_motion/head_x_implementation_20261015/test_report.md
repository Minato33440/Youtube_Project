# Ren_base10 — 頭部Xの初回実装

2026-10-15。Bossの新規base10への編集許可に基づき、Cubism 5.3.04 FREEのComputer Useで制作。参考イラストは方向感・雰囲気の目安とし、細身の輪郭、左右の瞳色、控えめな口元と自然な接続を優先した。

## 保存モデルと変更

- 編集先：`C:/Python/REX_AI/Youtube_Project/Live2D/model-ren-asagiri/model/base_motion/Ren_base10.cmo3`
- 最終保存：9,223,293 bytes、SHA256 `a9b4020907390afecf9815a6b75e52a457c8b176afd4c358c1084ccd2ec62a42`。
- GUI開始時のタブは参考イラスト入りbase9だったため、Cubismでbase10へ別名保存してから編集した。編集前のbase10は [Ren_base10_before_x.cmo3](Ren_base10_before_x.cmo3) に保護。9,216,421 bytes、SHA256 `c9a6f11a77f720c7749419ea9cb991fe7651dc4e52d86fac4164f4033d7ff109`。
- `Face_Warp`、`Hair_Y_Follow`、`ear_L/R`へ `ParamAngleX=-30/0/+30` を追加。Y=0で顔中央・顎・頬幅・髪の追従と近側耳の見え方を調整した。±15は補間確認位置であり、追加キーではない。
- `Neck-Clavicle`の子に `Neck_X_Follow`（Warp10）を追加し、首と影の2メッシュをその子へ。上側を顔へ追従させ、下側を固定。旧Neck-ClavicleのYキーは保持した。
- CMO3の変更はCubism操作のみ。検証スクリプトは読み取り専用。元PNG・PSD・参照イラストの画像や配置は変更していない。

## 確認した範囲

CubismでX=-30/-15/0/+15/+30を順に表示し、顔・髪・耳・首のつながりと正面復帰を確認。両端で両目の開閉0/0.5/1、口形0の閉口/最大開口を代表確認した。Smileは両眼0.5、視線XY=0、頭部Y=Z=0。代表表示で目立つ隙間や閉眼時の虹彩漏れは見られなかった。短いスライダー操作と静止表示の確認であり、動画による連続掃引や全表情条件の合格ではない。

X=0で既存Y=-30/+30も表示確認。終了時はXYZ=0、視線XY=0、Open左右=0.5、Smile左右=0.5、MouthOpen=0、MouthForm=0。通常の編集ガイド表示へ戻し、未保存表示なし。

主な証拠：

| 条件 | 画像 |
| --- | --- |
| X左右・中央 | [−30](x_minus30.jpg) / [−15](x_minus15.jpg) / [0](x_zero.jpg) / [+15](x_plus15.jpg) / [+30](x_plus30.jpg) |
| 閉眼 | [X−30](x_minus30_eyes_closed.jpg) / [X+30](x_plus30_eyes_closed.jpg) |
| 最大開眼 | [X−30](x_minus30_eyes_open.jpg) / [X+30](x_plus30_eyes_open.jpg) |
| 最大開口 | [X−30](x_minus30_mouth_open.jpg) / [X+30](x_plus30_mouth_open.jpg) |
| 既存Y | [下向き](y_minus30_x_zero.jpg) / [上向き](y_plus30_x_zero.jpg) |
| 終了時の正面 | [正面](final_neutral.jpg) |

[verify_head_x.py](verify_head_x.py) による保存CMO3の照合は **27項目PASS**。詳細は [verification.json](verification.json)。

- 全53 ArtMesh・既存30デフォーマ・28パラメータ定義を保持し、追加は首X親1個のみ。
- 全画像と配置、メッシュの頂点・三角形構成、物理設定、アトラス数を保持。
- 顔・髪・両耳のX=0における既存Y全キーフォームが編集前と一致。
- 首・影は親追加に伴いローカル座標が変換された。中立親の座標を戻すと全既存フォームとの差は最大 `5.66e-7`（旧親座標単位）。
- 対象外の目口・虹彩XY・眉・顎・Z・前髪とアホ毛の連動設定は保持。全キー登録に欠落・重複・未解決参照なし。

## 現在地と次工程

**X単独の初回たたき台。見た目の最終受入前。** 横向きは参考画の45度より控えめで、遠側の目の圧縮、頬から顎、耳と横髪の重なりはBossの見た目確認後に調整できる。Xの±30はパラメータ値であり、実角度を測定した値ではない。

XY四隅の専用形状、XY中間、Zとの複合、首Zの復旧、Physics応答、runtime・実機・本番アトラスは今回未実施。既存YへXキーを追加した箇所の編集はY=0に限られるため、複合姿勢の品質をX単独の確認結果から判断しない。次はXの見た目確認・必要箇所の補正を経てXY四隅へ進む。

## 作業と保存の記録

実編集はユーザー指定の元リポジトリ。Codexの作業ディレクトリ `C:/Python/REX_AI/.codex/b349/Youtube_Project/Live2D/model-ren-asagiri` と同期・移動していない。元リポジトリmainのHEADは `91493ca567bdc8558426c3f7acd815932575b9a6`。既存base9差分、`.codex/`・`docs/`等の未追跡状態を保持し、add/commit/pushなし。

担当は親Agentのみ、子Agent 0、forkなし。GUIは直列操作。実効モデル・推論強度・使用量・全作業の正確な所要時間は未取得。バックアップは当日14:05 JST頃、最終検証は14:26 JST頃（ファイル時刻・検証記録基準）。

手戻り：親選択ショートカットの誤認によるフォーカス移動、中心制御点とバウンディングボックスの干渉による全体移動、旧首親への試験的X登録は取り消した。最終の構造照合では想定した6既存オブジェクト以外の実データ変化なし。操作枠を隠して制御点を動かす手順は [Cubism公式の編集方法](https://docs.live2d.com/cubism-editor-manual/how-to-edit/) を参照した。

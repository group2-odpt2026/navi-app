# navi-app（負担の少ないルート案内・Web版）

改造したOTPにつないで動く、ルート案内の画面です。

| 画面 | デザイン |
|---|---|
| 検索（出発地・目的地・気になること） | C案 |
| ルート選択 | B案 |
| 案内（地図＋手順） | C案 |

## 動かし方（Mac）

### 1. はじめの1回だけ

```bash
brew install node        # Node.js（npm も一緒に入る）
cd navi-app
npm install              # 必要な部品を node_modules に入れる
```

### 2. 毎回

ターミナルを2つ使います。

**1つ目：OTPを起動する**（いつもと同じ）

```bash
java -Xmx4G -Dsickness.dir=$HOME/Desktop/otp/data/sickness -jar ~/odpt/OpenTripPlanner/otp-shaded/target/otp-shaded-2.10.0.jar --load --serve ~/Desktop/otp/data
```

**2つ目：画面を起動する**

```bash
cd navi-app
npm run dev
```

表示された `http://localhost:5173/` をブラウザで開きます。
スマホの見た目で確かめたいときは、Chromeの開発者ツールで端末の表示（iPhoneなど）に切り替えてください。

> 画面（5173番）からの問い合わせは、Viteが OTP（8080番）へ中継しています（`vite.config.ts`）。
> そのため、ブラウザのCORSの設定は気にしなくて大丈夫です。

## ファイルの役割

| ファイル | 役割 |
|---|---|
| `index.html` | 3つの画面の骨組み |
| `src/main.ts` | 画面の動き（入力・検索・一覧・案内） |
| `src/otp.ts` | OTPへの問い合わせ（GraphQL）。**OTPの形が変わったらここだけ直す** |
| `src/routes.ts` | OTPの結果を、画面に出す形（所要時間・運賃・手順）に変える |
| `src/burden.ts` | 酔い・混雑・坂の「少なめ／ふつう／多め」。**今は仮の値** |
| `src/map.ts` | 地図（OpenStreetMap＋Leaflet）。OTPが返した経路の線を描く |
| `src/sheet.ts` / `src/timepicker.ts` | 下から出るシート、時刻のドラムロール（プロトタイプから移したもの） |
| `src/pictos.ts` / `src/prototype.css` | プロトタイプのピクトグラムとCSS（そのまま） |
| `src/app.css` | 追加したCSS（候補の一覧、読み込み中、地図） |

## 今の状態（ステップ1）

- **本物**：ルート、時刻、運賃、乗る系統、地図の線、バス停の名前検索（OTPの `stops` を使用）
- **並び順**：OTPの `generalizedCost`（つらさの点数）の小さい順＝楽な順
- **仮の値**（`src/burden.ts`）
  - 酔い：バスに乗っている合計時間から仮に決めている
  - 混雑：いつも「ふつう」
  - 坂：歩く距離から仮に決めている
- **まだ効かないもの**：「酔いたくない」などのチェック。今のOTPは、起動時の `-Dsickness.dir` で常に酔いのコストが入る

## 次にやること

**ステップ2（OTP側）**
- 検索条件に3つの重み（酔い・混雑・坂）を追加する
- 区間（Leg）に酔いの値 S を返す項目を追加する

**ステップ3（この画面側）**
- `src/otp.ts` の `plan()` で、重み（`p.weights`）を渡す（TODOのコメントの場所）
- `src/burden.ts` の `sicknessBurden()` を、OTPが返す S に差し替える

## 公開（Vercel）について

- この画面は `npm run build` で `dist/` に静的なファイルができるだけなので、Vercelの無料版に載せられます
- OTPはVercelでは動かないので、別のサーバーで動かします。その住所を Vercel の環境変数 `VITE_OTP_GRAPHQL_URL` に入れます（`.env.example` を参照）
- 地図の画像は OpenStreetMap の公開サーバーから読んでいます。発表やデモ程度ならよいですが、多くの人に公開するときは地図の配信元を見直します

---

## 3要素統合版（酔い・坂・混雑＋気象庁リアルタイム天気）

- 酔い: SicknessCostCalculator (カーブ・信号・停留所密度)
- 坂: SlopeCostCalculator (DEM勾配倍率・登坂回数)
- 混雑: CrowdingCostCalculator (時間帯・運行間隔・周辺施設・気象庁リアルタイム天気)

※ OSM / GTFS / DEM / graph.obj などの大容量データは BOX から取得し otp-sickness-data/ に配置してください。

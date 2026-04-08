# アクキーメーカー

写真をアップロードするだけで、背景を透過しアクリルキーホルダー用 SVG を生成する Web アプリです。  
**すべてブラウザ内で処理されます。画像はサーバーに一切送信されません。**

---

## 使い方

1. 画像をドラッグ&ドロップ、またはクリックして選択
2. AI が自動で背景を除去
3. 被写体の輪郭に沿ったカットライン SVG が自動生成される
4. PNG（背景透過）または SVG（キーホルダー入稿用）をダウンロード

---

## 技術詳細

### 1. 背景除去 — `@imgly/background-removal`

[`@imgly/background-removal`](https://github.com/imgly/background-removal-js) は Anthropic・Meta・Google らの研究をもとに開発された ONNX Runtime Web ベースの背景除去ライブラリです。  
内部では [U²-Net](https://arxiv.org/abs/2005.09007)（2020）をベースとした軽量セグメンテーションモデルを WASM／WebGL バックエンドで推論します。

- モデルファイルは初回のみ CDN からダウンロードされ、以降は [Cache API](https://developer.mozilla.org/ja/docs/Web/API/Cache) でキャッシュされます。
- マルチスレッド推論には [`SharedArrayBuffer`](https://developer.mozilla.org/ja/docs/Web/JavaScript/Reference/Global_Objects/SharedArrayBuffer) が必要なため、`Cross-Origin-Opener-Policy: same-origin` と `Cross-Origin-Embedder-Policy: require-corp` ヘッダーを `serve.json` で設定しています（[Cross-Origin Isolation ガイド](https://web.dev/cross-origin-isolation-guide/)）。
- 出力は透明部分を持つ PNG（RGBA）として Blob で返されます。

---

### 2. アルファチャンネル抽出

背景除去後の PNG を [`OffscreenCanvas`](https://developer.mozilla.org/ja/docs/Web/API/OffscreenCanvas) に描画し、[`getImageData()`](https://developer.mozilla.org/ja/docs/Web/API/CanvasRenderingContext2D/getImageData) でピクセル列（RGBA の Uint8ClampedArray）を取得します。  
各ピクセルの `alpha > 10` を閾値として 0/1 の二値マスクを生成します。

大きな画像は処理速度を確保するため最大 500px に縮小してからトレースし、最後に座標をスケールアップして元サイズに戻します。

---

### 3. マーチングスキュア法による輪郭トレース

[マーチングスキュア（Marching Squares）](https://en.wikipedia.org/wiki/Marching_squares) は 2 値グリッドの等値線を抽出するアルゴリズムです。  
3D 版である [Marching Cubes](https://dl.acm.org/doi/10.1145/37402.37422)（Lorensen & Cline, 1987, SIGGRAPH）の 2D 版に相当します。

**処理の流れ：**

```
二値マスク（0/1 グリッド）
    ↓
2×2 のセルごとに 4 コーナーの値を読む
    ↓
16 通りのケーステーブルから線分を生成
    ↓
隣接する線分端点をたどって閉じたポリラインに結合
    ↓
最長パス（外周輪郭）を選択
```

**ケーステーブル（コーナービット：tl=8, tr=4, br=2, bl=1）：**

| case | 内側コーナー | 生成される線分 |
|------|-------------|----------------|
| 0, 15 | なし／全部 | なし |
| 1 | bl | 下辺中点 → 左辺中点 |
| 4 | tr | 上辺中点 → 右辺中点 |
| 5, 10 | 対角2点（鞍点） | 2本の独立した線分 |
| ... | ... | ... |

マーチングスキュアの鞍点（case 5・10）は曖昧性があります。本実装では「4-連結性」（上下左右のみ隣接とみなす）の解釈を採用し、鞍点を 2 本の独立した線分として処理しています。

---

### 4. 線分の接合（ポリライン構築）

マーチングスキュアが生成する線分は順不同です。これを閉じたポリラインに結合するために端点をキーとするハッシュマップを構築し、端点が一致する線分をつないでいきます。

座標は `x × 2, y × 2` の整数文字列をキーにすることで、0.5 刻みの浮動小数点を完全一致で比較できます。

---

### 5. Ramer-Douglas-Peucker（RDP）アルゴリズムによるパス簡略化

マーチングスキュアの出力はピクセル単位のギザギザした多点ポリラインです。  
[Ramer-Douglas-Peucker アルゴリズム](https://en.wikipedia.org/wiki/Ramer%E2%80%93Douglas%E2%80%93Peucker_algorithm) により、直線に近い点列を省略して点数を大幅に削減します。

**原理：**

1. 始点と終点を結ぶ直線を引く
2. その直線から最も離れた点を探す
3. 距離がしきい値 ε 未満なら中間点をすべて削除
4. ε 以上なら最遠点を境に再帰的に処理

本実装では ε = 0.8px を使用しています。

---

### 6. SVG 生成・カットライン

生成される SVG には以下が含まれます：

| 要素 | 説明 |
|------|------|
| `<image>` | 背景透過後の PNG（base64 埋め込み） |
| `<clipPath>` | 輪郭パスによるクリップ（画像を輪郭形状で切り抜き表示） |
| `<path>` | **カットライン**（マゼンタ `#e020c0`）|
| `<circle>` | キーリング穴のカットライン |

カットラインのマゼンタ（`#e020c0`）はレーザーカット業者への入稿ファイルで広く使われる色です（例：[pixiv FACTORY SVG 仕様](https://factory.pixiv.net/)）。

SVG は自己完結（self-contained）なファイルで、画像データを base64 で埋め込んでいます。そのままレーザーカット業者に入稿可能です。

---

## ファイル構成

```
.
├── index.html    # アプリ本体（HTML + CSS + JavaScript）
├── serve.json    # Cross-Origin Isolation ヘッダー設定（npx serve 用）
└── README.md     # このファイル
```

---

## ローカル起動

```bash
npx serve . 
```

`http://localhost:<port>` をブラウザで開いてください。

> `file://` での直接開示は ES Modules の制約により動作しません。必ず HTTP サーバー経由で起動してください。

---

## 参考文献

- Lorensen, W. E., & Cline, H. E. (1987). [Marching cubes: A high resolution 3D surface construction algorithm](https://dl.acm.org/doi/10.1145/37402.37422). *ACM SIGGRAPH Computer Graphics*, 21(4), 163–169.
- Ramer, U. (1972). [An iterative procedure for the polygonal approximation of plane curves](https://www.sciencedirect.com/science/article/pii/S0146664X72800170). *Computer Graphics and Image Processing*, 1(3), 244–256.
- Douglas, D. H., & Peucker, T. K. (1973). [Algorithms for the reduction of the number of points required to represent a digitized line or its caricature](https://cartographica.utpjournals.press/doi/10.3138/FM57-6770-U75U-7727). *Cartographica*, 10(2), 112–122.
- Qin, X., Zhang, Z., Huang, C., Dehghan, M., Zaiane, O. R., & Jagersand, M. (2020). [U²-Net: Going deeper with nested U-structure for salient object detection](https://arxiv.org/abs/2005.09007). *Pattern Recognition*, 106, 107404.
- MDN Web Docs: [OffscreenCanvas](https://developer.mozilla.org/ja/docs/Web/API/OffscreenCanvas)
- web.dev: [Cross-Origin Isolation ガイド](https://web.dev/cross-origin-isolation-guide/)

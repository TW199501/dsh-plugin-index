# dsh-plugin-index

[TW199501](https://github.com/TW199501) 開發的 [DeepSeek Harness](https://github.com/deepseek-ai/dsh) 外掛索引，
使用 DSH 外掛市場的 **format 1** 格式：一份 JSON 檔，列出可安裝的 bundle、顯示用的中繼資料，以及每個版本
從哪個 commit 安裝。

**索引網址（加進 DSH 的就是這個）**

```
https://raw.githubusercontent.com/TW199501/dsh-plugin-index/main/index.json
```

## 目前收錄的外掛

| 外掛 | 版本 | 分類 | 說明 |
|---|---|---|---|
| [`dsh-calculator`](https://github.com/TW199501/dsh-calculator) | 1.0.1 | 工具 | 側邊欄計算機：螢幕鍵盤、即時算式、紀錄與複製結果 |
| [`dsh-notebook`](https://github.com/TW199501/dsh-notebook) | 1.1.0 | 筆記 | 資料夾樹 Markdown 筆記本，內建 md-editor-rt 即時預覽 |
| [`dsh-locale-zh-tw`](https://github.com/TW199501/dsh-locale-zh-tw) | 0.2.2-rc.5 | 語言 | 繁體中文（台灣）介面語言 |

每個版本都釘在一個**已推送到 GitHub 的 commit** 上，DSH 安裝時會用像
`git+https://github.com/TW199501/dsh-calculator.git#fbaa05d…` 的網址把 package 加進 profile。

## 在 DSH 加入索引源

1. 開啟 **設定 → 外掛（Plugins）**
2. 切到 **Discover** 分頁
3. 按 **Add index source**（新增索引來源），貼上上面的索引網址
4. Discover 就會列出這些外掛：點卡片看完整說明，按 **Install** 安裝

沒有 Discover 分頁，代表這個 profile 沒裝 `@deepseek-ai/dsh-experimental-plugin-market-bundle`；
在 **設定 → 外掛 → 已安裝** 把它打開即可。

也可以直接寫進 profile 的 `cordis.patch.yml`（路徑 `${DSH_PROFILE_DIR}/cordis.patch.yml`）：

```yaml
- id: plugin-market
  name: "@deepseek-ai/dsh-plugin-market"
  config:
    indexes:
      - https://raw.githubusercontent.com/TW199501/dsh-plugin-index/main/index.json
```

## 維護方式

`index.json` 不要手改；改 `plugins.json`，再重新產生。

### 新增一個外掛

1. 把外掛 package 推上 GitHub（必須是 **public** repo：DSH 讀索引與安裝都不帶憑證）
2. 在 `plugins.json` 的 `plugins` 陣列加一筆：

   ```json
   {
     "dir": "dsh-foo",
     "repo": "https://github.com/TW199501/dsh-foo",
     "category": "tools",
     "keywords": ["foo"],
     "title": { "en": "Foo", "zh-tw": "福" },
     "description": { "en": "One line.", "zh-tw": "一行說明。" }
   }
   ```

   `dir` 是外掛本機 checkout 的目錄（相對 `DSH_PLUGINS_DIR`），`repo` 是它的 GitHub 網址。
   選填：`engines`（宣告相容的 DSH 版本範圍）、`author`、`labels`、`icon`、`name`。
3. `node tools/build-index.mjs`
4. commit 並 push `index.json`

### 更新已列出的外掛

1. 在外掛 repo 把 `package.json` 的 `version` 往上調（DSH 用版本判斷有沒有新版）並 push
2. 回到這個 repo 執行 `node tools/build-index.mjs`
3. commit 並 push `index.json`

`build-index.mjs` 會：

- 要求本機 HEAD 與 `origin` 的 HEAD 相同——沒推上去的 commit 不能列
- 從**那個 commit** 讀 `package.json` 與 `icon.svg`（不是工作目錄），所以索引描述的就是已發布的內容
- 把圖示內嵌成 `data:` URL（上限 32 KiB），索引因此自帶圖示、不依賴分支上的檔案
- 用 `tools/check-index.mjs` 驗證格式後才寫檔

### 檢查

```sh
node tools/check-index.mjs index.json    # 只驗證
node tools/build-index.mjs --check       # 檢查 index.json 是否為目前外掛狀態的最新產生結果
```

`tools/check-index.mjs` 是 DSH 官方驗證器 `@deepseek-ai/dsh-plugin-market-index` 的 format 1 規則重寫，
沒有相依套件，新 clone 不用安裝就能跑；GitHub Actions 會在每次 push 執行它。

## 環境變數

| 變數 | 預設 | 用途 |
|---|---|---|
| `DSH_PLUGINS_DIR` | `~/Documents/deepseek-harness/default-workspace` | 外掛本機 checkout 所在目錄，`dir` 相對它 |
| `DSH_INDEX_URL` | `https://raw.githubusercontent.com/TW199501/dsh-plugin-index/main/index.json` | 驗證相對圖示時使用的索引網址 |

## 檔案

| 檔案 | 用途 |
|---|---|
| `index.json` | 產生出來的索引（format 1），DSH 讀的就是這個 |
| `plugins.json` | 索引標題、分類與外掛清單；唯一需要手改的檔案 |
| `tools/build-index.mjs` | 由 `plugins.json` 與本機 checkout 產生 `index.json` |
| `tools/check-index.mjs` | 依 format 1 規則驗證索引 |
| `.github/workflows/validate.yml` | push 時驗證 `index.json` |

## 限制

- 只列得出**已推送到 GitHub 的 commit**：本機未推送的版本不會出現在索引裡。
- 外掛 repo 必須公開；DSH 讀索引、讀說明與 git 安裝都不帶憑證。
- 只有「從 git commit 安裝」的副本才會出現 **Update**；以 `link:`（本機目錄）安裝的副本要重新安裝。
- 索引本身沒有簽章：索引內容是作者聲明，實際安裝的內容以 package 的 `package.json` 為準。
- `engines.dsh` 的版本範圍在 `check-index.mjs` 只能做形狀檢查（不引入 `semver` 相依套件）。

## 授權

MIT

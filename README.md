# dsh-plugin-index

[TW199501](https://github.com/TW199501) 開發的 [DeepSeek Harness](https://github.com/deepseek-ai/dsh) 外掛索引，
使用 DSH 外掛市場的 **format 1** 格式：一份 JSON 檔，列出可安裝的 bundle、顯示用的中繼資料，以及每個版本
從哪個 commit 安裝。

**索引網址（加進 DSH 的就是這個）**

```
https://raw.githubusercontent.com/TW199501/dsh-plugin-index/index-data/index.json
```

## 版本

目前版本 [`v0.1.2`](https://github.com/TW199501/dsh-plugin-index/releases/tag/v0.1.2)。
`v<semver>` 標記的是工具與文件的版本（這個 repo 沒有 `package.json`）；索引資料本身沒有版本，
`format: 1` 才是格式版本。打版本的流程見 [BRANCHING.md](BRANCHING.md)。

## 收錄標準

外掛只要符合這幾點，重建時就會**自動收錄**，不需要改這個 repo：

| 條件 | 說明 |
| --- | --- |
| repo 名稱以 `dsh-` 開頭 | 本索引的統一命名標準，也是探索範圍（`discover.match: ["dsh-*"]`） |
| repo 是 **public** | DSH 讀索引、讀說明、git 安裝都不帶憑證 |
| `package.json` 宣告 `dsh.bundle` | 沒有的 repo（例如這個索引本身、文件 repo）會被跳過 |
| 根目錄有 `icon.svg` | 會內嵌成 `data:` 網址，上限 32 KiB（可用 `plugins.json` 的 `icon` 換檔名） |

## 目前收錄的外掛

| 外掛 | 版本 | 分類 | 說明 |
|---|---|---|---|
| [`dsh-calculator`](https://github.com/TW199501/dsh-calculator) | 1.0.2 | 工具 | 側邊欄計算機：螢幕鍵盤、即時算式、紀錄與複製結果 |
| [`dsh-notebook`](https://github.com/TW199501/dsh-notebook) | 1.4.0 | 筆記 | 資料夾樹 Markdown 筆記本，內建 md-editor-rt 即時預覽 |
| [`dsh-locale-zh-tw`](https://github.com/TW199501/dsh-locale-zh-tw) | 0.3.0-rc.2-1 | 語言 | 繁體中文（台灣）介面語言 |
| [`@tw199501/dsh-browser`](https://github.com/TW199501/dsh-browser-webview) | 0.7.0 | — | 右側邊欄的 Orca 瀏覽器分頁（DSH Desktop webview） |
| [`dsh-learning-tutor`](https://github.com/TW199501/dsh-learning-tutor) | 1.0.4 | — | 「學習問答小老師」智能體預設：引導式問答、上網查證與 Markdown 筆記 |
| [`dsh-subscription-login`](https://github.com/TW199501/dsh-subscription-login) | 1.0.0 | — | Claude（Pro/Max）與 ChatGPT（Codex）訂閱制登入卡片 |

版本以 [`index-data` 的 `index.json`](https://raw.githubusercontent.com/TW199501/dsh-plugin-index/index-data/index.json) 為準；
分類欄 `—` 表示沒有在 `plugins.json` 指定 `category`（自動收錄的項目不會自動分類）。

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
      - https://raw.githubusercontent.com/TW199501/dsh-plugin-index/index-data/index.json
```

## 這個 repo 的分支

程式碼與產生的索引分開，所以索引更新不會碰到受保護分支（見 [BRANCHING.md](BRANCHING.md)）：

| 分支 | 內容 | 誰更新 |
| --- | --- | --- |
| `main` / `dev` / `release` | 工具、設定、文件 | 人（照 elf-team-rule 的 PR 與快轉流程） |
| `index-data` | **只有 `index.json`**（產生物，不進程式碼分支） | `rebuild-index` workflow 的機器人 |

DSH 讀的是 `index-data`，所以自動收錄完全不需要 `main` 有任何變更。

## 自動收錄

外掛 repo 的 `main` 有 push 時，它的 CI（`notify-index` job）會用 `INDEX_DISPATCH_TOKEN` 呼叫 index repo 的
`workflow_dispatch` API，[`rebuild-index`](.github/workflows/rebuild.yml) 立刻重建，不用等排程。
token 的設定方式見 [docs/token-setup.md](docs/token-setup.md)。
`schedule`（每 30 分鐘）只是備援——GitHub 對 cron 會延遲或略過——也可以在
**Actions → rebuild-index → Run workflow** 手動觸發。每次會：

1. 用 GitHub API 列出 `discover.owner` 名下符合 `discover.match`（`dsh-*`）的 public repo
2. 跳過 `discover.ignore`、fork，以及 `package.json` 沒有宣告 `dsh.bundle` 的 repo
3. clone 每個 repo 的預設分支，把 HEAD commit 釘進索引
4. 只有 `index.json` 真的變了，才提交並推送到 `index-data`

新外掛的流程就是：開發完 → push 到一個 `dsh-*` 的 public repo 的 `main` → 它的 CI 觸發重建 →
Discover 就看到它。不用回來改任何檔案。

### 卡片文案怎麼來的

沒有在 `plugins.json` 寫的外掛，顯示資料自動取：

| 欄位 | 來源 |
|---|---|
| `title` | `locale/<語言>.json` 的 `meta.title`（`en` 必備，其他語言照檔名，`zh-TW` → `zh-tw`） |
| `description` | `locale/<語言>.json` 的 `meta.description`，沒有就用 `package.json` 的 `description` |
| `keywords` | `package.json` 的 `keywords` |
| `author` | `plugins.json` 最上層的 `author` |
| `category`、`labels`、`engines` | **不自動取**，要分類或宣告 DSH 相容版本時在 `plugins.json` 指定 |

### 覆寫或補欄位

在 `plugins.json` 的 `plugins` 加一筆，用 `repo` 對應（一律寫 `https://github.com/<owner>/<name>`）：

```json
{
  "repo": "https://github.com/TW199501/dsh-locale-zh-tw",
  "category": "language",
  "keywords": ["locale", "zh-tw"],
  "engines": { "dsh": ">=0.2.2-rc.5 <0.3.0" },
  "title": { "en": "Traditional Chinese interface", "zh-tw": "繁體中文介面" },
  "description": { "en": "One line.", "zh-tw": "一行說明。" }
}
```

有寫的欄位以 `plugins.json` 為準，順序也照這裡排；列在這裡的 repo 不受 `discover.match` 限制
（但 repo 必須能讀到、且是 bundle，否則建置會報錯）。

### 不想上架某個 repo

- 在 `discover.ignore` 加 pattern，例如 `"dsh-experimental-*"`
- 或把 repo 改成 private（索引與安裝都不帶憑證，private repo 讀不到）
- 沒有 `dsh.bundle` 的 repo 本來就不會被收錄

### 版本更新

外掛 repo 有新 commit、且 `package.json` 的 `version` 有調高時，排程重建後索引就會出現新版本。
已從 git commit 安裝的副本會出現 **Update**（`link:` 安裝的副本要重新安裝）。

## 本機重建（選用）

```sh
node tools/build-index.mjs           # 掃 DSH_PLUGINS_DIR 的 checkout，產生 index.json（已在 .gitignore）
node tools/build-index.mjs --check   # 比對已發佈的 index-data/index.json
```

本機模式會掃 `DSH_PLUGINS_DIR` 底下所有 git checkout，用 `remote.origin.url` 判斷是哪個 repo，
所以資料夾名稱不必等於 repo 名稱（例如本機的 `zh-tw-locale/` 對應 `dsh-locale-zh-tw`）。
它會要求每個 checkout 的 HEAD 與 `origin` 相同——還沒 push 的 commit 不能列進索引。

驗證：

```sh
node tools/check-index.mjs index.json    # 依 format 1 規則驗證
```

`tools/check-index.mjs` 是 DSH 官方驗證器 `@deepseek-ai/dsh-plugin-market-index` 的 format 1 規則重寫，
沒有相依套件，新 clone 不用安裝就能跑。[`validate-index`](.github/workflows/validate.yml) 會在每次 push
與 PR 用同一條探索路徑重建一次，確認索引建得出來也合乎格式。

## 環境變數

| 變數 | 預設 | 用途 |
|---|---|---|
| `DSH_PLUGINS_DIR` | `~/Documents/deepseek-harness/default-workspace` | 本機模式要掃的外掛 checkout 目錄 |
| `DSH_INDEX_URL` | `…/index-data/index.json` | 驗證相對圖示時使用的索引網址 |
| `GITHUB_TOKEN` / `GH_TOKEN` | — | `--ci` 讀取 repo 清單所需（Actions 內由 `secrets.GITHUB_TOKEN` 提供） |
| `GITHUB_REPOSITORY_OWNER` | `discover.owner` | `--ci` 要掃的帳號 |

## 檔案

| 檔案 | 用途 |
|---|---|
| `plugins.json` | 索引標題、分類、探索規則與外掛覆寫設定 |
| `tools/build-index.mjs` | 探索 `dsh-*` repo 並產生 `index.json`（本機模式、`--ci`、`--check`） |
| `tools/check-index.mjs` | 依 format 1 規則驗證索引 |
| `.github/workflows/rebuild.yml` | 由 `repository_dispatch`／`workflow_dispatch`／排程／手動觸發，探索並發佈到 `index-data` |
| `docs/token-setup.md` | `INDEX_DISPATCH_TOKEN` 的建立、設定與驗證 |
| `.github/workflows/validate.yml` | push／PR 時重建並驗證索引 |
| `BRANCHING.md` | 這個 repo 的分支規範 |

`index.json` 不在任何程式碼分支上（`.gitignore` 已忽略）；產生後由 workflow 發佈到 `index-data`。

## 限制

- 正常由外掛 repo push `main` 後的 CI 觸發（`workflow_dispatch` API，見 [docs/token-setup.md](docs/token-setup.md)）；排程（每 30 分鐘）只是備援，GitHub 可能延遲或略過。
- DSH 端另有 **10 分鐘索引快取**；索引更新後，Discover 按重新整理或等快取過期才會看到。
- 自動收錄的項目沒有 `category` 與 `engines`；像語言包這種綁 DSH 版本的，要自己補 `engines.dsh`。
- 外掛 repo 必須公開；DSH 讀索引、讀說明與 git 安裝都不帶憑證。
- 只有「從 git commit 安裝」的副本會出現 **Update**。
- 索引沒有簽章：索引內容是作者聲明，實際安裝的內容以 package 的 `package.json` 為準。
- `engines.dsh` 的版本範圍在 `check-index.mjs` 只能做形狀檢查（不引入 `semver` 相依套件）。

## 授權

MIT

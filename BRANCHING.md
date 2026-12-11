# 分支規範：本 repo 為【第 3 種：自有專案】

> 依 elf-team-rule 的「三種 repo 類型（貢獻型 fork／私有 fork／自有專案）」；本檔只記錄這個 repo 的設定。人與 AI 動手前請先讀完本檔。

## 本 repo 資訊

| 項目 | 值 |
| --- | --- |
| 類型 | 第 3 種：自有專案（沒有上游） |
| 本 repo（`origin`） | `TW199501/dsh-plugin-index` |
| 部署位置 | `index-data` 分支上的 `index.json`；DSH 以 `https://raw.githubusercontent.com/TW199501/dsh-plugin-index/index-data/index.json` 讀取 |
| 版本與 tag | `v<semver>`，目前 `v0.1.0`；打在 `main` 的提交上，由維護者手動建立 |

行尾：LF。

## 分支用途

| 分支 | 用途 | 可否提交 | 從哪裡更新 |
| --- | --- | --- | --- |
| `main` | 主庫：索引工具、設定與文件 | **不提交，只快轉** | `release` |
| `dev` | 整合測試 | 只能經由開發分支合併 | — |
| `feat/`、`fix/`、`docs/`、`chore/` | 開發 | 可以 | 從 `dev` 開出 |
| `release` | 唯一的穩定版 | **不提交，只快轉** | 測過的 `dev` |
| `hotfix/` | 緊急修正 | 可以 | 從 `origin/release` 開出 |
| `index-data` | **產生的索引資料**，只有 `index.json` | 只由 `rebuild-index` workflow 提交 | 每次重建 |

`index-data` 是資料分支，不是程式碼分支，因此不受 `main`／`dev`／`release` 的保護與快轉規則限制：
GitHub Actions 的機器人直接對它提交，`main` 的程式碼變更完全不需要為了更新索引而發生。

## 常用指令

開發（與 elf-team-rule 相同）：

```
git fetch origin
git switch -c feat/<短名> origin/dev
```

推分支後對 `dev` 開 PR；**PR 由維護者合併**，AI 助手只開 PR，不自行合併（使用者明示例外時除外）。

發佈（`dev` 測試通過後）：

```
git fetch origin
git log --oneline origin/release..origin/dev   # 先列出會帶進去的提交，給使用者確認
git switch release
git merge --ff-only origin/release
git merge --ff-only origin/dev
git push origin release
```

更新主庫：

```
git fetch origin
git log --oneline origin/main..origin/release
git switch main
git merge --ff-only origin/release
git push origin main
```

打版本 tag（這個 repo 沒有 `package.json`，版本號由維護者決定；tag 一律打在 `main`）：

```
git fetch origin
git switch main && git merge --ff-only origin/main
git tag -a v<版本> -m "v<版本> — plugin index for DeepSeek Harness"
git push origin v<版本>
gh release create v<版本> --title v<版本> --generate-notes
```

索引本身沒有版本，`format: 1` 才是資料格式版本；`v<semver>` 只標記工具與文件的版本。

本 repo 特有的索引發佈（平常由排程處理）：

```
gh workflow run rebuild-index --repo TW199501/dsh-plugin-index   # 要立刻更新索引時
gh run list --repo TW199501/dsh-plugin-index --workflow rebuild-index --limit 1
```

只想確認索引是否已是最新，不改任何東西：

```
node tools/build-index.mjs --check   # 比對已發佈的 index-data/index.json
```

## 分支保護設定建議

* **`main` 與 `release`**：禁止 force push、禁止刪除、只允許維護者 push。**不要**設「必須經過 Pull Request」：這兩條分支是在本機 `merge --ff-only` 後直接 push 的。
* **`dev`**：禁止 force push、禁止刪除；開發分支一律經 PR 合併，用 merge commit，維護者保留直接 push 權限，給 hotfix 發佈後的 `release` → `dev` 合回使用。
* **`index-data`**：不要納入保護規則（機器人需要直接 push）；它只放產生的 `index.json`，沒有審查價值。

## 禁止事項

* 不在 `main`、`release` 上提交，也不 force push。
* 不手動提交 `index-data`；它只由 `rebuild-index` workflow 產生（第一次建立時除外）。
* 不把 `main` 上的 `index.json` 當發佈來源；DSH 讀的一律是 `index-data` 分支。
* 不在未經 `release` → `main` 快轉的提交上打版本 tag。
* 不在 check runs 未全部通過時快轉 `release`。
* AI 助手只建立 PR 讓維護者合併，不自行合併 PR、不快轉 `main`／`release`；使用者明示例外時才照其指示。
* `--ff-only` 失敗或合併有衝突時，停下來回報，不要自行處理。

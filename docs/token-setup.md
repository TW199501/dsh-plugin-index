# 觸發索引重建的 token（`INDEX_DISPATCH_TOKEN`）

外掛 repo 的 CI 在 push 到 `main` 後，用 repo secret `INDEX_DISPATCH_TOKEN` 呼叫 index repo 的
`workflow_dispatch` API，叫 [`rebuild-index`](../.github/workflows/rebuild.yml) 立刻重建索引：

```
POST /repos/TW199501/dsh-plugin-index/actions/workflows/rebuild.yml/dispatches
```

## 需要的 token

一個 fine-grained personal access token：

| 設定 | 值 |
|---|---|
| Token name | `dsh-plugin-index-dispatch` |
| Resource owner | `TW199501` |
| Repository access | Only select repositories → `TW199501/dsh-plugin-index` |
| Repository permissions | **Actions: Read and write**（`workflow_dispatch` API 所需）；Metadata: Read-only（自動帶） |
| Expiration | 自選（例如 90 天）；到期日記下來 |

不需要 `Contents`、不需要其他 repo 的權限。`repository_dispatch` API 需要 `Contents: write`，本索引不使用它。

## 建立

1. 開 <https://github.com/settings/personal-access-tokens/new>
   （或 Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token）
2. 依上表設定
3. **Generate token** → 複製 `github_pat_…`（**只顯示一次**）

已有的 token 可以在 Fine-grained tokens 清單點進去按 **Regenerate token**（設定保留、只換值）。

## 設到各外掛 repo

```sh
for r in dsh-calculator dsh-notebook dsh-locale-zh-tw dsh-learning-tutor dsh-subscription-login dsh-browser-webview; do
  gh secret set INDEX_DISPATCH_TOKEN -R TW199501/$r
done
```

每個指令會提示 `Paste your secret`，貼上 `github_pat_…` 後 Enter（輸入是隱藏的）。
不要用 `--body` 把 token 放在指令列，會留在 shell history。

## 驗證

```sh
gh secret list -R TW199501/dsh-browser-webview --json name -q '.[].name'
```

要看到 `INDEX_DISPATCH_TOKEN`（列表只有名字，看不到值）。

合併並快轉到 `main` 之後：

```sh
gh run list -R TW199501/dsh-browser-webview --limit 3               # notify-index 應為 success
gh run list -R TW199501/dsh-plugin-index --workflow rebuild-index --limit 3   # 多一筆 workflow_dispatch success
```

| 錯誤 | 原因 |
|---|---|
| 403 | token 沒有 `Actions: Read and write` |
| 401 | token 值不對或已撤銷 |

## 不要放進 repo 的東西

- token 的值（只放 GitHub secrets 與你的 password manager）
- secret 頁面的截圖
- 到期日可以記，但不要記 token 值

## 替代方案

不用 token 也可以手動觸發（用你 `gh` 登入的憑證）：

```sh
gh workflow run rebuild-index -R TW199501/dsh-plugin-index
```

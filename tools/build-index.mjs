#!/usr/bin/env node
/**
 * Rebuilds index.json from the public Git repositories of your DSH plugins.
 *
 * Two discovery modes:
 *   local (default)  scan DSH_PLUGINS_DIR for checkouts whose `origin` matches `discover` in plugins.json
 *   --ci             list the owner's public repositories through the GitHub API and clone them
 *
 * A repository is listed only when its `package.json` declares `dsh.bundle`. Entries in `plugins.json` supply
 * display metadata and are always listed; everything else is derived from the plugin's `locale/*.json` display
 * metadata and `package.json`.
 *
 * The build writes `index.json` into the working tree; it is not committed on any code branch. The
 * `rebuild-index` workflow publishes it to the unprotected `index-data` branch, which is what DSH reads.
 *
 * Usage:
 *   node tools/build-index.mjs            rewrite index.json
 *   node tools/build-index.mjs --ci       discover through the GitHub API (GitHub Actions)
 *   node tools/build-index.mjs --check    fail when origin/index-data is not what this run would build
 *
 * Environment:
 *   DSH_PLUGINS_DIR           local checkouts (default: ~/Documents/deepseek-harness/default-workspace)
 *   DSH_INDEX_URL             published URL, used to validate relative icons
 *   GITHUB_TOKEN / GH_TOKEN   required by --ci
 *   GITHUB_REPOSITORY_OWNER   owner used by --ci (default: discover.owner in plugins.json)
 */

import { execFileSync } from 'node:child_process'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkIndex, compareVersions } from './check-index.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const CONFIG_FILE = join(ROOT, 'plugins.json')
const INDEX_FILE = join(ROOT, 'index.json')
const PLUGINS_DIR = process.env.DSH_PLUGINS_DIR ?? join(homedir(), 'Documents', 'deepseek-harness', 'default-workspace')
const INDEX_URL = process.env.DSH_INDEX_URL ?? 'https://raw.githubusercontent.com/TW199501/dsh-plugin-index/index-data/index.json'
const CHECKOUTS = join(tmpdir(), 'dsh-plugin-index-checkouts')
const MAX_ICON_BYTES = 32 * 1024

/** Run git and return its output without trimming, for file contents. */
function runGitRaw (args, dir) {
  return execFileSync('git', dir === undefined ? args : ['-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

/** Run git in `dir` (or the current directory when it is undefined). */
function runGit (args, dir) {
  try {
    return execFileSync('git', dir === undefined ? args : ['-C', dir, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  } catch (error) {
    const detail = error.stderr?.toString().trim()
    const where = dir === undefined ? '' : `（${dir}）`
    throw new Error(`git ${args.join(' ')}${where} 失敗：${detail === undefined || detail === '' ? error.message : detail}`)
  }
}

/** Canonical `https` repository URL for an https or ssh remote, without a trailing slash or `.git`. */
function canonicalRepo (value) {
  let text = String(value).trim()
  const scp = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+)$/u.exec(text)
  if (scp !== null) text = `https://${scp[1]}/${scp[2]}`
  if (!URL.canParse(text)) throw new Error(`不是合法的 repo 網址：${value}`)
  const parsed = new URL(text)
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error(`repo 只支援 http(s) 網址：${value}`)
  return parsed.href.replace(/\/$/u, '').replace(/\.git$/u, '')
}

function repoName (repo) {
  return repo.slice(repo.lastIndexOf('/') + 1)
}

function globToRegExp (pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/gu, '\\$&').replace(/\*/gu, '.*').replace(/\?/gu, '.')
  return new RegExp(`^${escaped}$`, 'u')
}

/** Whether a repository name is picked up by `discover` (`ignore` wins over `match`). */
function discovered (name, discover) {
  if ((discover.ignore ?? []).some(pattern => globToRegExp(pattern).test(name))) return false
  return (discover.match ?? ['dsh-*']).some(pattern => globToRegExp(pattern).test(name))
}

/** Checkouts of the local clones whose `origin` names a repository `discover` selects, plus explicit ones. */
async function discoverLocal (discover, explicit) {
  const found = []
  for (const entry of await readdir(PLUGINS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const dir = join(PLUGINS_DIR, entry.name)
    let remote
    try {
      // The configured URL, before any `url.<base>.insteadOf` rewrite, so a mirror or proxy still identifies the repository.
      remote = runGit(['config', '--get', 'remote.origin.url'], dir)
    } catch {
      continue
    }
    const repo = canonicalRepo(remote)
    if (!discovered(repoName(repo), discover) && !explicit.has(repo)) continue
    found.push({ repo, dir })
  }
  return found
}

/** The owner's public repositories, cloned into a temporary directory. */
async function discoverCi (discover, explicit) {
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN
  if (token === undefined) throw new Error('--ci 需要 GITHUB_TOKEN（或 GH_TOKEN）環境變數')
  const owner = process.env.GITHUB_REPOSITORY_OWNER ?? discover.owner
  if (owner === undefined) throw new Error('--ci 需要 GITHUB_REPOSITORY_OWNER，或 plugins.json 的 discover.owner')

  const repositories = []
  for (let page = 1; page <= 20; page += 1) {
    const url = `https://api.github.com/users/${owner}/repos?per_page=100&page=${String(page)}&sort=full_name&type=owner`
    const response = await fetch(url, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'user-agent': 'dsh-plugin-index' },
    })
    if (!response.ok) throw new Error(`讀取 ${owner} 的 repo 清單失敗（HTTP ${String(response.status)}）：${await response.text()}`)
    const batch = await response.json()
    repositories.push(...batch)
    if (batch.length < 100) break
  }

  await rm(CHECKOUTS, { recursive: true, force: true })
  await mkdir(CHECKOUTS, { recursive: true })

  const wanted = repositories.filter(repository =>
    !repository.fork && (discovered(repository.name, discover) || explicit.has(canonicalRepo(repository.html_url))))
  const found = []
  const seen = new Set()
  const clone = (repo) => {
    const dir = join(CHECKOUTS, repoName(repo))
    runGit(['clone', '--depth', '1', '--single-branch', '--quiet', `${repo}.git`, dir])
    return dir
  }
  for (const repository of wanted) {
    const repo = canonicalRepo(repository.html_url)
    seen.add(repo)
    found.push({ repo, dir: clone(repo) })
  }
  // A repository named by plugins.json is listed even when `discover` does not select it or another owner owns it.
  for (const repo of explicit) {
    if (seen.has(repo)) continue
    found.push({ repo, dir: clone(repo) })
  }
  return found
}

/** Local display metadata: `locale/<language>.json` `meta.title` and `meta.description`. */
function localeDisplay (dir, commit) {
  const title = {}
  const description = {}
  let files = []
  try {
    files = runGit(['ls-tree', '--name-only', `${commit}:locale`], dir).split('\n')
  } catch {
    return { title, description }
  }
  for (const file of files) {
    const match = /^([A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*)\.json$/u.exec(file)
    if (match === null) continue
    const language = match[1].toLowerCase()
    let meta
    try {
      meta = JSON.parse(runGit(['show', `${commit}:locale/${file}`], dir)).meta
    } catch {
      continue
    }
    if (typeof meta?.title === 'string' && meta.title.trim() !== '') title[language] = meta.title
    if (typeof meta?.description === 'string' && meta.description.trim() !== '') description[language] = meta.description
  }
  return { title, description }
}

/**
 * One listed plugin, or `undefined` when the repository is not a DSH bundle.
 * @param {{repo: string, dir: string}} checkout - repository URL and its checkout.
 * @param {object} config - the whole plugins.json.
 * @param {object|undefined} override - the plugins.json entry that names this repository.
 * @param {boolean} verifyPublished - require the checkout's HEAD to be what `origin` publishes (local mode).
 */
async function readPlugin (checkout, config, override, verifyPublished) {
  const { repo, dir } = checkout
  const head = runGit(['rev-parse', 'HEAD'], dir)

  let manifest
  try {
    manifest = JSON.parse(runGit(['show', `${head}:package.json`], dir))
  } catch {
    return undefined
  }
  if (manifest.dsh?.bundle === undefined) return undefined

  if (override?.name !== undefined && override.name !== manifest.name) {
    throw new Error(`${repo}：plugins.json 寫的名稱 ${override.name} 與 package.json 的 ${manifest.name} 不同`)
  }

  if (verifyPublished) {
    const output = runGit(['ls-remote', '--symref', 'origin', 'HEAD'], dir)
    const branch = /^ref: refs\/heads\/(\S+)\tHEAD$/mu.exec(output)?.[1]
    const published = /^([0-9a-f]{40})\tHEAD$/mu.exec(output)?.[1]
    if (published === undefined) throw new Error(`${repo}：讀不到 origin 的 HEAD，請確認 remote 與網路`)
    if (published !== head) {
      throw new Error(
        `${repo}：本機 HEAD ${head.slice(0, 7)} 尚未推送到 origin/${branch ?? 'HEAD'}（${published.slice(0, 7)}）。`
        + '索引只能列出已發布的 commit。',
      )
    }
  }

  const iconFile = override?.icon ?? 'icon.svg'
  let icon
  try {
    const svg = execFileSync('git', ['-C', dir, 'show', `${head}:${iconFile}`], { encoding: 'utf8' })
    const bytes = Buffer.byteLength(svg)
    if (bytes > MAX_ICON_BYTES) throw new Error(`${iconFile} 有 ${String(bytes)} bytes，超過內嵌圖示的 32 KiB 上限`)
    icon = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
  } catch (error) {
    throw new Error(`${repo}：讀不到圖示 ${iconFile}（${error.message}）`)
  }

  const locale = localeDisplay(dir, head)
  const derivedTitle = Object.keys(locale.title).length === 0 ? manifest.name : locale.title
  const derivedDescription = Object.keys(locale.description).length === 0
    ? (typeof manifest.description === 'string' ? { en: manifest.description } : undefined)
    : locale.description
  const title = withEnglish(override?.title ?? derivedTitle, manifest.name)
  const description = withEnglish(override?.description ?? derivedDescription, typeof manifest.description === 'string' ? manifest.description : undefined)
  const keywords = override?.keywords ?? (Array.isArray(manifest.keywords) ? manifest.keywords.filter(keyword => typeof keyword === 'string') : [])
  const author = override?.author ?? config.author
  const publishTimestamp = Number(runGit(['show', '-s', '--format=%ct', head], dir))
  const versions = [{
    version: manifest.version,
    publishTimestamp,
    source: { type: 'git', url: repo, commit: head },
    ...(override?.engines === undefined ? {} : { engines: override.engines }),
  }]
  versions.sort((left, right) => compareVersions(right.version, left.version))

  return {
    explicit: override !== undefined,
    plugin: {
      name: manifest.name,
      ...(title === undefined ? {} : { title }),
      ...(description === undefined ? {} : { description }),
      icon,
      ...(author === undefined ? {} : { author }),
      homepage: repo,
      repository: { url: repo },
      metadata: {
        ...(override?.category === undefined ? {} : { category: override.category }),
        keywords,
        labels: override?.labels ?? [],
        sortKeys: override?.sortKeys ?? {},
      },
      versions,
    },
  }
}

function localised (value) {
  if (value === undefined) return undefined
  return typeof value === 'string' ? value : { ...value }
}

/** A localized value that keeps `en`: a string is English already, an object gains `en` from `fallback`. */
function withEnglish (value, fallback) {
  if (value === undefined || typeof value === 'string') return value
  if (Object.hasOwn(value, 'en') || fallback === undefined) return value
  return { ...value, en: fallback }
}

async function buildIndex ({ ci }) {
  const config = JSON.parse(await readFile(CONFIG_FILE, 'utf8'))
  const discover = config.discover ?? {}
  const explicitEntries = new Map()
  for (const entry of config.plugins ?? []) {
    if (typeof entry.repo !== 'string') throw new Error('plugins.json：每一筆外掛都要有 repo')
    explicitEntries.set(canonicalRepo(entry.repo), entry)
  }
  const explicit = new Set(explicitEntries.keys())
  const checkouts = ci
    ? await discoverCi(discover, explicit)
    : await discoverLocal(discover, explicit)

  const listed = new Map()
  for (const checkout of checkouts) {
    const result = await readPlugin(checkout, config, explicitEntries.get(checkout.repo), !ci)
    if (result !== undefined) listed.set(checkout.repo, result)
  }

  const ordered = []
  for (const [repo, entry] of explicitEntries) {
    const result = listed.get(repo)
    if (result === undefined) {
      throw new Error(`plugins.json 列出的 ${repo} 沒有被收錄：找不到它的 checkout，或它的 package.json 沒有宣告 dsh.bundle`)
    }
    ordered.push(result)
  }
  const extras = [...listed.entries()].filter(([repo]) => !explicitEntries.has(repo)).map(([, result]) => result)
  extras.sort((left, right) => left.plugin.name.localeCompare(right.plugin.name))
  ordered.push(...extras)

  const index = {
    format: 1,
    title: localised(config.index.title),
    ...(config.index.description === undefined ? {} : { description: localised(config.index.description) }),
    metadata: {
      ...(config.index.categories === undefined ? {} : { categories: config.index.categories }),
      ...(config.index.labels === undefined ? {} : { labels: config.index.labels }),
      ...(config.index.sortKeys === undefined ? {} : { sortKeys: config.index.sortKeys }),
    },
    plugins: ordered.map(result => result.plugin),
  }
  checkIndex(index, INDEX_URL)

  const summary = ordered.map(({ plugin, explicit }) =>
    `${plugin.name.padEnd(22)} ${plugin.versions[0].version.padEnd(14)} ${plugin.versions[0].source.commit.slice(0, 7)}`
    + `  ${explicit ? 'plugins.json' : '自動收錄'}  ${(Buffer.byteLength(plugin.icon) / 1024).toFixed(1)} KiB 圖示`)
  return { text: `${JSON.stringify(index, null, 2)}\n`, summary }
}

async function main (argv) {
  const ci = argv.includes('--ci')
  const { text, summary } = await buildIndex({ ci })
  if (argv.includes('--check')) {
    let published
    try {
      runGit(['fetch', '--quiet', '--depth=1', 'origin', 'index-data'])
      published = runGitRaw(['show', 'FETCH_HEAD:index.json'])
    } catch {
      console.error('讀不到已發佈的 index-data/index.json：先讓 rebuild-index 發佈一次，或確認 origin remote 可用。')
      process.exitCode = 1
      return
    }
    if (published !== text) {
      console.error('已發佈的索引與目前 repo 狀態不同：執行 node tools/build-index.mjs 後發佈，或等 rebuild-index 排程。')
      process.exitCode = 1
      return
    }
    console.log(summary.join('\n'))
    console.log(`OK: index-data/index.json 已是最新（${String(summary.length)} 個外掛）`)
    return
  }
  await writeFile(INDEX_FILE, text)
  console.log(summary.join('\n'))
  console.log(`寫入 ${INDEX_FILE}（${String(summary.length)} 個外掛）；發佈由 rebuild-index workflow 推到 index-data 分支`)
}

try {
  await main(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}

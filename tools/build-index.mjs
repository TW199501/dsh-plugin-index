#!/usr/bin/env node
/**
 * Regenerates index.json from plugins.json and the local Git checkouts of the listed plugins.
 *
 * For every plugin it pins the commit that `origin` currently publishes, reads `package.json` and `icon.svg`
 * from that commit (not from the working tree, so a dirty checkout cannot publish metadata the commit lacks),
 * and inlines the icon as a `data:` URL. The result is validated with the same format-1 rules DSH applies
 * before it is written.
 *
 * Usage:
 *   node tools/build-index.mjs            rewrite index.json
 *   node tools/build-index.mjs --check    fail when index.json is not what this script would write
 *
 * Environment:
 *   DSH_PLUGINS_DIR   directory holding the plugin checkouts (default: ~/Documents/deepseek-harness/default-workspace)
 *   DSH_INDEX_URL     the URL index.json is published at, used to validate relative icons
 */

import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkIndex, compareVersions } from './check-index.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const CONFIG_FILE = join(ROOT, 'plugins.json')
const INDEX_FILE = join(ROOT, 'index.json')
const PLUGINS_DIR = process.env.DSH_PLUGINS_DIR ?? join(homedir(), 'Documents', 'deepseek-harness', 'default-workspace')
const INDEX_URL = process.env.DSH_INDEX_URL ?? 'https://raw.githubusercontent.com/TW199501/dsh-plugin-index/main/index.json'
const MAX_ICON_BYTES = 32 * 1024

function git (dir, args) {
  try {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (error) {
    const detail = error.stderr?.toString().trim()
    throw new Error(`git ${args.join(' ')}（${dir}）失敗：${detail === undefined || detail === '' ? error.message : detail}`)
  }
}

/** The commit and branch `origin` publishes, as the network sees them. */
function remoteHead (dir) {
  const output = git(dir, ['ls-remote', '--symref', 'origin', 'HEAD'])
  const branch = /^ref: refs\/heads\/(\S+)\tHEAD$/mu.exec(output)?.[1]
  const commit = /^([0-9a-f]{40})\tHEAD$/mu.exec(output)?.[1]
  if (commit === undefined) throw new Error(`${dir}：讀不到 origin 的 HEAD，請確認 remote 設定與網路`)
  return { branch, commit }
}

function canonicalRepo (url) {
  if (!URL.canParse(url)) throw new Error(`repo 不是合法的網址：${url}`)
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:') throw new Error(`repo 必須是 https 網址：${url}`)
  return parsed.href.replace(/\/$/u, '').replace(/\.git$/u, '')
}

function localisedText (value) {
  if (value === undefined) return undefined
  return typeof value === 'string' ? value : { ...value }
}

async function buildPlugin (entry, config, summary) {
  const dir = resolve(PLUGINS_DIR, entry.dir)
  const repo = canonicalRepo(entry.repo)
  const head = git(dir, ['rev-parse', 'HEAD'])
  const published = remoteHead(dir)
  if (head !== published.commit) {
    throw new Error(
      `${entry.dir}：本機 HEAD ${head.slice(0, 7)} 尚未推送到 origin/${published.branch ?? 'HEAD'}`
      + `（${published.commit.slice(0, 7)}）。請先 push，索引只能列出已發布的 commit。`,
    )
  }

  const manifest = JSON.parse(git(dir, ['show', `${head}:package.json`]))
  if (manifest.dsh?.bundle === undefined) {
    throw new Error(`${entry.dir}：package.json 沒有宣告 dsh.bundle，DSH 不會把它當成可安裝的 bundle`)
  }
  if (entry.name !== undefined && entry.name !== manifest.name) {
    throw new Error(`${entry.dir}：plugins.json 寫的名稱 ${entry.name} 與 package.json 的 ${manifest.name} 不同`)
  }

  const iconFile = entry.icon ?? 'icon.svg'
  let icon
  try {
    const svg = execFileSync('git', ['-C', dir, 'show', `${head}:${iconFile}`], { encoding: 'utf8' })
    const bytes = Buffer.byteLength(svg)
    if (bytes > MAX_ICON_BYTES) throw new Error(`${iconFile} 有 ${String(bytes)} bytes，超過內嵌圖示的 32 KiB 上限`)
    icon = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
  } catch (error) {
    throw new Error(`${entry.dir}：讀不到圖示 ${iconFile}（${error.message}）`)
  }

  const publishTimestamp = Number(git(dir, ['show', '-s', '--format=%ct', head]))
  const versions = [{
    version: manifest.version,
    publishTimestamp,
    source: { type: 'git', url: repo, commit: head },
    ...(entry.engines === undefined ? {} : { engines: entry.engines }),
  }]
  versions.sort((left, right) => compareVersions(right.version, left.version))

  const title = localisedText(entry.title)
  const description = localisedText(entry.description)
  const author = entry.author ?? config.author
  const plugin = {
    name: manifest.name,
    ...(title === undefined ? {} : { title }),
    ...(description === undefined ? {} : { description }),
    icon,
    ...(author === undefined ? {} : { author }),
    homepage: repo,
    repository: { url: repo },
    metadata: {
      ...(entry.category === undefined ? {} : { category: entry.category }),
      keywords: entry.keywords ?? [],
      labels: entry.labels ?? [],
      sortKeys: entry.sortKeys ?? {},
    },
    versions,
  }
  summary.push(`${manifest.name.padEnd(22)} ${manifest.version.padEnd(14)} ${head.slice(0, 7)}  ${(Buffer.byteLength(icon) / 1024).toFixed(1).padStart(4)} KiB 圖示`)
  return plugin
}

async function buildIndex () {
  const config = JSON.parse(await readFile(CONFIG_FILE, 'utf8'))
  if (!Array.isArray(config.plugins) || config.plugins.length === 0) throw new Error('plugins.json 的 plugins 必須是非空陣列')
  const summary = []
  const plugins = []
  for (const entry of config.plugins) plugins.push(await buildPlugin(entry, config, summary))
  const index = {
    format: 1,
    title: config.index.title,
    ...(config.index.description === undefined ? {} : { description: config.index.description }),
    metadata: {
      ...(config.index.categories === undefined ? {} : { categories: config.index.categories }),
      ...(config.index.labels === undefined ? {} : { labels: config.index.labels }),
      ...(config.index.sortKeys === undefined ? {} : { sortKeys: config.index.sortKeys }),
    },
    plugins,
  }
  checkIndex(index, INDEX_URL)
  return { text: `${JSON.stringify(index, null, 2)}\n`, summary }
}

async function main (argv) {
  const { text, summary } = await buildIndex()
  if (argv.includes('--check')) {
    let current = ''
    try {
      current = await readFile(INDEX_FILE, 'utf8')
    } catch {
      // A missing index.json is out of date by definition.
    }
    if (current !== text) {
      console.error('index.json 不是最新內容：請執行 node tools/build-index.mjs 並提交結果。')
      process.exitCode = 1
      return
    }
    console.log(summary.join('\n'))
    console.log(`OK: index.json 已是最新（${String(summary.length)} 個外掛）`)
    return
  }
  await writeFile(INDEX_FILE, text)
  console.log(summary.join('\n'))
  console.log(`寫入 ${INDEX_FILE}（${String(summary.length)} 個外掛）`)
}

try {
  await main(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}

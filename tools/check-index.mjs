#!/usr/bin/env node
/**
 * Validates a DeepSeek Harness plugin market index (format 1).
 *
 * The rule set mirrors `@deepseek-ai/dsh-plugin-market-index`, the validator DSH itself runs before it
 * lists an index, so a broken index fails here instead of in Discover. It is dependency-free on purpose:
 * `node tools/check-index.mjs` works in a fresh clone with no install step.
 *
 * Usage:
 *   node tools/check-index.mjs [index.json]
 *
 * DSH_INDEX_URL overrides the URL relative icon references resolve against (default: the file's own URL).
 */

import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** A violated format-1 rule; `path` is the JSON path of the offending value. */
export class IndexCheckError extends Error {
  constructor (path, reason) {
    super(`${path} ${reason}`)
    this.name = 'IndexCheckError'
    this.path = path
    this.reason = reason
  }
}

const LANGUAGE_ID = /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/u
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/u
const PACKAGE_NAME_MAX_LENGTH = 214
const NUMERIC = '(?:0|[1-9]\\d*)'
const PRERELEASE_PART = `(?:${NUMERIC}|\\d*[a-zA-Z-][0-9a-zA-Z-]*)`
const SEMVER = new RegExp(
  `^${NUMERIC}\\.${NUMERIC}\\.${NUMERIC}(?:-${PRERELEASE_PART}(?:\\.${PRERELEASE_PART})*)?(?:\\+[0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*)?$`, 'u',
)
// A deliberately loose range check: exact SemVer points (the common case) are checked above, and a full range
// parser would need the `semver` package this repository avoids depending on.
const SEMVER_RANGE_SHAPE = /^[0-9A-Za-z.*+^~<>=|-]+(?:\s+[0-9A-Za-z.*+^~<>=|-]+)*$/u
const COMMIT = /^[0-9a-f]{40}$/u
const PATH_SEGMENT = /^[A-Za-z0-9._@+-]+$/u
const DATA_ICON = /^data:(?:image\/svg\+xml|image\/png|image\/jpeg|image\/webp);base64,([A-Za-z0-9+/]*={0,2})$/u
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u
const MAX_INLINE_ICON_BYTES = 32 * 1024
const MAX_PUBLISH_TIMESTAMP = 1e11

function fail (path, reason) {
  throw new IndexCheckError(path, reason)
}

function objectAt (value, path) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(path, 'must be an object')
  return value
}

function stringAt (value, path) {
  if (typeof value !== 'string' || value.trim() === '') fail(path, 'must be a string with a non-whitespace character')
  return value
}

function optional (object, key, path, read) {
  return Object.hasOwn(object, key) ? read(object[key], `${path}.${key}`) : undefined
}

function localized (value, path) {
  if (typeof value === 'string') return stringAt(value, path)
  const object = objectAt(value, path)
  const text = {}
  for (const [language, member] of Object.entries(object)) {
    if (!LANGUAGE_ID.test(language)) fail(`${path}.${language}`, 'must be keyed by a lowercase language id')
    text[language] = stringAt(member, `${path}.${language}`)
  }
  if (!Object.hasOwn(text, 'en')) fail(path, 'must contain en')
  return text
}

function declarations (value, path, read) {
  const members = objectAt(value, path)
  const ids = new Set()
  for (const [id, member] of Object.entries(members)) {
    if (id === '') fail(path, 'must not declare an empty id')
    read(objectAt(member, `${path}.${id}`), `${path}.${id}`)
    ids.add(id)
  }
  return ids
}

function declaredId (value, path, declared) {
  const id = stringAt(value, path)
  if (!declared.has(id)) fail(path, `references undeclared id ${JSON.stringify(id)}`)
  return id
}

function httpUrl (value, path, protocols) {
  const text = stringAt(value, path)
  let url
  try {
    url = new URL(text)
  } catch {
    fail(path, 'must be an absolute URL')
  }
  if (!protocols.includes(url.protocol)) fail(path, `must use ${protocols.join(' or ')}`)
  if (url.username !== '' || url.password !== '') fail(path, 'must not contain credentials')
  if (url.href.includes('?') || url.href.includes('#')) fail(path, 'must not contain a query or fragment')
  return url
}

function homepageUrl (value, path) {
  const text = stringAt(value, path)
  if (!URL.canParse(text)) fail(path, 'must be an absolute URL')
  const url = new URL(text)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') fail(path, 'must use https: or http:')
  return url.href
}

function gitUrl (value, path) {
  const url = httpUrl(value, path, ['https:'])
  if (url.href !== value) fail(path, 'must be a canonical URL')
  if (!/^(?:\/[^/]+){2,}$/u.test(url.pathname)) fail(path, 'must name a repository with at least two path segments')
  if (/\.(?:tgz|tar\.gz)$/iu.test(url.pathname)) fail(path, 'must name a repository, not a tarball')
  return url.href
}

function packagePath (value, path) {
  const text = stringAt(value, path)
  if (text.split('/').some(segment => segment === '.' || segment === '..' || !PATH_SEGMENT.test(segment))) {
    fail(path, 'must be a relative directory of letters, digits, and ._@+- segments without . or ..')
  }
  return text
}

function icon (value, path, indexUrl) {
  const text = stringAt(value, path)
  if (text.startsWith('data:')) {
    const match = DATA_ICON.exec(text)
    const payload = match?.[1]
    if (payload === undefined || payload === '' || !BASE64.test(payload)) {
      fail(path, 'must be a base64 SVG, PNG, JPEG, or WebP data URL')
    }
    const bytes = payload.length / 4 * 3 - (payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0)
    if (bytes > MAX_INLINE_ICON_BYTES) fail(path, `must not exceed ${String(MAX_INLINE_ICON_BYTES / 1024)} KiB of decoded bytes`)
    return text
  }
  let resolved
  try {
    resolved = new URL(text, indexUrl)
  } catch {
    fail(path, 'must be a URL reference')
  }
  if (resolved.protocol !== 'https:' && (resolved.origin === 'null' || resolved.origin !== new URL(indexUrl).origin)) {
    fail(path, 'must resolve to https or the index origin')
  }
  return resolved.href
}

function versionRecord (value, path) {
  const object = objectAt(value, path)
  const version = stringAt(object.version, `${path}.version`)
  if (!SEMVER.test(version)) fail(`${path}.version`, 'must be an exact SemVer version')
  const publishTimestamp = object.publishTimestamp
  if (typeof publishTimestamp !== 'number' || !Number.isInteger(publishTimestamp) || publishTimestamp < 0 || publishTimestamp >= MAX_PUBLISH_TIMESTAMP) {
    fail(`${path}.publishTimestamp`, 'must be an integer number of Unix seconds in [0, 10^11)')
  }
  if (object.engines !== undefined) {
    const engines = objectAt(object.engines, `${path}.engines`)
    optional(engines, 'dsh', `${path}.engines`, (member, at) => {
      const range = stringAt(member, at)
      if (range.startsWith('workspace:')) fail(at, 'must not be a workspace: range')
      if (!SEMVER_RANGE_SHAPE.test(range)) fail(at, 'must be a SemVer range')
    })
  }
  const source = objectAt(object.source, `${path}.source`)
  if (source.type === 'npm') {
    optional(source, 'registry', `${path}.source`, (member, at) => httpUrl(member, at, ['https:', 'http:']))
  } else if (source.type === 'git') {
    const commit = stringAt(source.commit, `${path}.source.commit`)
    if (!COMMIT.test(commit)) fail(`${path}.source.commit`, 'must be a lowercase 40-hex-digit commit SHA')
    gitUrl(source.url, `${path}.source.url`)
    optional(source, 'path', `${path}.source`, packagePath)
  } else {
    fail(`${path}.source.type`, 'must be "npm" or "git"')
  }
  return { version }
}

/** SemVer 2.0.0 precedence: negative when `a` sorts before `b`. */
export function compareVersions (a, b) {
  const parse = (text) => {
    const core = /^([^-+]+)(?:-([^+]+))?/u.exec(text)
    return { numbers: core[1].split('.').map(Number), prerelease: core[2]?.split('.') ?? [] }
  }
  const left = parse(a)
  const right = parse(b)
  for (let index = 0; index < 3; index += 1) {
    const difference = (left.numbers[index] ?? 0) - (right.numbers[index] ?? 0)
    if (difference !== 0) return difference
  }
  if (left.prerelease.length === 0 || right.prerelease.length === 0) {
    return right.prerelease.length - left.prerelease.length
  }
  for (let index = 0; index < Math.max(left.prerelease.length, right.prerelease.length); index += 1) {
    const one = left.prerelease[index]
    const two = right.prerelease[index]
    if (one === undefined) return -1
    if (two === undefined) return 1
    const oneNumeric = /^\d+$/u.test(one)
    const twoNumeric = /^\d+$/u.test(two)
    if (oneNumeric && twoNumeric) {
      const difference = Number(one) - Number(two)
      if (difference !== 0) return difference
    } else if (oneNumeric !== twoNumeric) {
      return oneNumeric ? -1 : 1
    } else if (one !== two) {
      return one < two ? -1 : 1
    }
  }
  return 0
}

/**
 * Validate one parsed format-1 index.
 * @param {unknown} value parsed JSON.
 * @param {string} indexUrl absolute URL the index is read from; relative icons resolve against it.
 * @returns {{ plugins: number }} the number of listed plugins.
 * @throws {IndexCheckError} for the first violated rule.
 */
export function checkIndex (value, indexUrl) {
  if (!URL.canParse(indexUrl)) fail('$', `index URL ${JSON.stringify(indexUrl)} must be an absolute URL`)
  const object = objectAt(value, '$')
  if (object.format !== 1) fail('$.format', 'must be 1')
  localized(object.title, '$.title')
  optional(object, 'description', '$', localized)

  const metadata = object.metadata === undefined ? {} : objectAt(object.metadata, '$.metadata')
  const categories = optional(metadata, 'categories', '$.metadata', (member, at) =>
    declarations(member, at, (declaration, path) => localized(declaration.title, `${path}.title`))) ?? new Set()
  const labels = optional(metadata, 'labels', '$.metadata', (member, at) =>
    declarations(member, at, (declaration, path) => localized(declaration.title, `${path}.title`))) ?? new Set()
  const sortKeys = optional(metadata, 'sortKeys', '$.metadata', (member, at) =>
    declarations(member, at, (declaration, path) => {
      localized(declaration.title, `${path}.title`)
      if (declaration.order !== 'asc' && declaration.order !== 'desc') fail(`${path}.order`, 'must be "asc" or "desc"')
    })) ?? new Set()

  if (!Array.isArray(object.plugins)) fail('$.plugins', 'must be an array')
  const names = new Set()
  object.plugins.forEach((entry, position) => {
    const path = `$.plugins[${String(position)}]`
    const plugin = objectAt(entry, path)
    const name = stringAt(plugin.name, `${path}.name`)
    if (name.length > PACKAGE_NAME_MAX_LENGTH || !PACKAGE_NAME.test(name)) fail(`${path}.name`, 'must be a valid npm package name')
    if (names.has(name)) fail(`${path}.name`, `duplicates ${name}`)
    names.add(name)

    optional(plugin, 'title', path, localized)
    optional(plugin, 'description', path, localized)
    optional(plugin, 'icon', path, (member, at) => icon(member, at, indexUrl))
    optional(plugin, 'author', path, stringAt)
    optional(plugin, 'homepage', path, homepageUrl)
    optional(plugin, 'repository', path, (member, at) => {
      const repository = objectAt(member, at)
      httpUrl(repository.url, `${at}.url`, ['https:', 'http:'])
      optional(repository, 'directory', at, packagePath)
    })

    const pluginMetadata = plugin.metadata === undefined || plugin.metadata === null ? {} : objectAt(plugin.metadata, `${path}.metadata`)
    const field = (key, read) => pluginMetadata[key] === null ? undefined : optional(pluginMetadata, key, `${path}.metadata`, read)
    field('category', (member, at) => declaredId(member, at, categories))
    field('keywords', (member, at) => {
      if (!Array.isArray(member)) fail(at, 'must be an array')
      member.forEach((keyword, index) => {
        if (typeof keyword !== 'string') fail(`${at}[${String(index)}]`, 'must be a string')
      })
    })
    field('labels', (member, at) => {
      if (!Array.isArray(member)) fail(at, 'must be an array')
      const ids = member.map((label, index) => declaredId(label, `${at}[${String(index)}]`, labels))
      if (new Set(ids).size !== ids.length) fail(at, 'must not repeat a label')
    })
    field('sortKeys', (member, at) => {
      for (const [id, sortValue] of Object.entries(objectAt(member, at))) {
        declaredId(id, `${at}.${id}`, sortKeys)
        if (sortValue === null) continue
        if (typeof sortValue !== 'number' || !Number.isFinite(sortValue)) fail(`${at}.${id}`, 'must be a finite number')
      }
    })

    if (!Array.isArray(plugin.versions) || plugin.versions.length === 0) fail(`${path}.versions`, 'must be a non-empty array')
    const seen = new Set()
    const listed = plugin.versions.map((version, index) => {
      const at = `${path}.versions[${String(index)}]`
      const record = versionRecord(version, at)
      if (seen.has(record.version)) fail(`${at}.version`, `duplicates ${record.version}`)
      seen.add(record.version)
      return record.version
    })
    for (let index = 1; index < listed.length; index += 1) {
      if (compareVersions(listed[index - 1], listed[index]) < 0) {
        fail(`${path}.versions[${String(index)}].version`, 'must not precede the previous version')
      }
    }
  })
  return { plugins: object.plugins.length }
}

async function main (argv) {
  const file = resolve(argv[2] ?? 'index.json')
  const indexUrl = process.env.DSH_INDEX_URL ?? pathToFileURL(file).href
  let value
  try {
    value = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    console.error(`${file}: ${error.message}`)
    process.exitCode = 1
    return
  }
  try {
    const { plugins } = checkIndex(value, indexUrl)
    console.log(`OK: ${file} — ${String(plugins)} plugin(s)`)
  } catch (error) {
    if (!(error instanceof IndexCheckError)) throw error
    console.error(`${file}: ${error.path} ${error.reason}`)
    process.exitCode = 1
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv)
}

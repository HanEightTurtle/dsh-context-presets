// Dependency-free release check: manifest targets, locale parity, and icon.
// Run by `npm run check` and by CI; it never imports the plugin itself.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const at = (name) => join(root, name)
const fail = (message) => { throw new Error(message) }
const expand = (pattern) => {
  if (!pattern.includes('*')) return existsSync(at(pattern)) ? [pattern] : []
  const dir = dirname(pattern)
  const base = pattern.slice(pattern.lastIndexOf('/') + 1)
  if (!existsSync(at(dir))) return []
  const matcher = new RegExp('^' + base.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$')
  return readdirSync(at(dir)).filter((name) => matcher.test(name)).map((name) => (dir === '.' ? name : dir + '/' + name))
}
const mustExist = (pattern, label) => {
  if (expand(pattern).length === 0) fail(label + ' has no match for ' + pattern)
}

const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8'))
if (typeof pkg.name !== 'string' || pkg.name.length === 0) fail('package.json name is missing')
if (typeof pkg.version !== 'string' || !/^\d+\.\d+\.\d+/.test(pkg.version)) fail('package.json version is not semver')
if (pkg.type !== 'module') fail('package.json type must be module')

const index = readFileSync(at('index.js'), 'utf8')
const versionMatch = index.match(/export const version = '([^']+)'/)
if (versionMatch === null) fail('index.js does not export a version')
if (versionMatch[1] !== pkg.version) fail('index.js version ' + versionMatch[1] + ' != package.json ' + pkg.version)

const client = readFileSync(at('client.js'), 'utf8')
if (!/window\.__ModuleLoader__\.load\(\{/.test(client)) fail('client.js is not a client module bundle')
if (!/id: "dsh-context-presets"/.test(client)) fail('client.js factory id does not match the package')

for (const [key, target] of Object.entries(pkg.exports || {})) mustExist(target, 'exports[' + key + ']')
for (const entry of pkg.files || []) mustExist(entry, 'files entry')
for (const entry of ['index.js', 'client.js', 'cordis.patch.yml', 'README.md', 'CHANGELOG.md', 'LICENSE']) mustExist(entry, 'runtime file')

const dsh = pkg.dsh || {}
if (!dsh.bundle || typeof dsh.bundle.patch !== 'string') fail('dsh.bundle.patch is missing')
mustExist(dsh.bundle.patch, 'dsh.bundle.patch')
if (!dsh.client || dsh.client.platform !== 'web') fail('dsh.client.platform must be web')
if (dsh.client.immediately !== true) fail('dsh.client.immediately should be true for a global panel')
if (!Array.isArray(dsh.client.inject) || dsh.client.inject.length === 0) fail('dsh.client.inject is empty')

const patch = readFileSync(at(dsh.bundle.patch), 'utf8')
if (!patch.includes('name: ' + pkg.name)) fail(dsh.bundle.patch + ' does not insert ' + pkg.name)

// Official harness packages are peers: a plugin that lists them as hard
// dependencies pins the host and breaks every profile it is installed into.
for (const name of Object.keys(pkg.dependencies || {})) {
  if (name.startsWith('@deepseek-ai/')) fail('@deepseek-ai packages must be peerDependencies, not dependencies: ' + name)
}
for (const name of ['@deepseek-ai/dsh', 'react', 'react-dom']) {
  if (typeof (pkg.peerDependencies || {})[name] !== 'string' || pkg.peerDependencies[name].length === 0) {
    fail('peerDependencies.' + name + ' must declare a version range')
  }
  if (!pkg.peerDependenciesMeta || pkg.peerDependenciesMeta[name]?.optional !== true) {
    fail('peerDependenciesMeta.' + name + '.optional must be true')
  }
}

for (const locale of ['en', 'zh']) {
  const file = 'locale/' + locale + '.json'
  mustExist(file, 'manifest locale')
  const document = JSON.parse(readFileSync(at(file), 'utf8'))
  if (!document.meta || typeof document.meta.title !== 'string' || document.meta.title.length === 0) fail(file + ' has no meta.title')
  if (typeof document.meta.description !== 'string' || document.meta.description.length === 0) fail(file + ' has no meta.description')
}

const icon = 'icon.svg'
mustExist(icon, 'icon')
if (statSync(at(icon)).size > 256 * 1024) fail(icon + ' exceeds 256 KiB')
const iconText = readFileSync(at(icon), 'utf8').trim()
if (!iconText.startsWith('<svg') && !iconText.startsWith('<?xml')) fail(icon + ' is not SVG')

// Storefront tile: a GitHub-hosted raster image, because the listing refuses
// vectors. icon.svg stays for the Plugin Manager; icon-180.png is the file a
// data/plugins entry points at with `icon:`, and it ships in the npm package.
const rasterIcon = 'icon-180.png'
mustExist(rasterIcon, 'storefront icon')
if (!(pkg.files || []).includes(rasterIcon)) fail(rasterIcon + ' is not in package.json files')
const raster = readFileSync(at(rasterIcon))
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
if (raster.length < 24 || !raster.subarray(0, 8).equals(pngSignature)) fail(rasterIcon + ' is not a PNG')
if (raster.subarray(12, 16).toString('ascii') !== 'IHDR') fail(rasterIcon + ' has no IHDR chunk')
if (raster.length > 256 * 1024) fail(rasterIcon + ' exceeds 256 KiB')
const tileWidth = raster.readUInt32BE(16)
const tileHeight = raster.readUInt32BE(20)
if (tileWidth !== tileHeight) fail(rasterIcon + ' must be square (got ' + tileWidth + 'x' + tileHeight + ')')
if (tileWidth < 96 || tileWidth > 1024) fail(rasterIcon + ' should be 96-1024 px (got ' + tileWidth + ')')

// Optional screenshots.json, read by storefronts straight from this repo.
// Relative paths must stay inside the package; absolute URLs must be https on
// GitHub hosting. Same rules the awesome-dsh-plugin submission is checked by.
const screenshotsFile = 'screenshots.json'
if (existsSync(at(screenshotsFile))) {
  const document = JSON.parse(readFileSync(at(screenshotsFile), 'utf8'))
  const list = Array.isArray(document) ? document : (Array.isArray(document?.screenshots) ? document.screenshots : null)
  if (list === null) fail(screenshotsFile + ' must be an array or { "screenshots": [...] }')
  if (list.length < 1 || list.length > 8) fail(screenshotsFile + ' must list 1-8 images')
  const githubHosts = new Set(['raw.githubusercontent.com', 'user-images.githubusercontent.com', 'camo.githubusercontent.com', 'github.com'])
  for (const entry of list) {
    if (typeof entry !== 'string' || entry.trim() === '') fail(screenshotsFile + ' has a non-string or empty entry')
    if (/^https?:\/\//i.test(entry)) {
      let parsed
      try { parsed = new URL(entry) } catch { fail(screenshotsFile + ' has an invalid URL: ' + entry) }
      if (parsed.protocol !== 'https:') fail(screenshotsFile + ' URL must be https: ' + entry)
      if (!githubHosts.has(parsed.hostname)) fail(screenshotsFile + ' URL must be GitHub-hosted: ' + entry)
      continue
    }
    if (entry.startsWith('/')) fail(screenshotsFile + ' paths must be relative: ' + entry)
    if (entry.split('/').includes('..')) fail(screenshotsFile + ' paths may not leave the plugin directory: ' + entry)
    mustExist(entry, 'screenshot')
  }
}

// Both baseline locale dictionaries must declare exactly the same keys, and
// every literal t("...") in the client must exist in them. The dictionaries are
// read from the bundle itself (the client exports them for this check) instead
// of regex-slicing the source, which broke on any reformatting.
globalThis.window = { __ModuleLoader__: { load(definition) { globalThis.__clientDefinition = definition } } }
await import(pathToFileURL(at('client.js')).href + '?manifest-check=' + Date.now())
const definition = globalThis.__clientDefinition
if (!definition || typeof definition.factory !== 'function') fail('client.js did not register a module')
// The factory only defines components; a permissive stub satisfies its two
// require() calls without pulling React into the check.
const stub = new Proxy({}, { get: () => () => ({}) })
const clientModule = definition.factory(() => stub)
const locales = clientModule && clientModule.__locales
if (!locales || typeof locales.zh !== 'object' || typeof locales.en !== 'object') fail('client does not export __locales')
const zhKeys = new Set(Object.keys(locales.zh))
const enKeys = new Set(Object.keys(locales.en))
if (zhKeys.size === 0 || enKeys.size === 0) fail('client locale dictionaries are empty')
for (const key of zhKeys) if (!enKeys.has(key)) fail('locale key missing from en: ' + key)
for (const key of enKeys) if (!zhKeys.has(key)) fail('locale key missing from zh: ' + key)
for (const match of client.matchAll(/\bt\(\s*"([^"]+)"\s*[,)]/g)) {
  if (!zhKeys.has(match[1])) fail('t("' + match[1] + '") has no locale entry')
}

console.log('MANIFEST OK', pkg.name + '@' + pkg.version, zhKeys.size + ' locale keys')

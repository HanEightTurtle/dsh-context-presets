// dsh-context-presets - host half.
//
// A profile is one complete recipe for a request: which sections, runtime
// contexts and tool schemas are kept, which are removed, which texts are
// replaced, plus an optional persona prefix/suffix. On every model step the
// profile is resolved for the session (manual override -> workspace binding ->
// model binding -> default) and applied in the system-prompt waterfall.
//
// Captures are diagnostic only. The waterfall stages the assembly it just
// produced (one object, no measurement) and materializes a catalog row set only
// when a client asks for the panel. A step nobody looks at therefore costs no
// schema stringify, no per-character scan and no disk write.
import { mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve as resolvePath } from 'node:path'

export const name = 'context-presets'
export const inject = ['tools', 'systemPrompt', 'webServer']
export const version = '0.3.1'

const RPC_PATH = '/context-presets-rpc'
// state.json and catalog.json are the only documents that outlive the process,
// so they are the only two that carry a format version.
const STATE_VERSION = 3
const CATALOG_VERSION = 1
const MAX_BODY_BYTES = 4 * 1024 * 1024
const MAX_TEXT = 200000
const MAX_NAMES = 200
const MAX_REPLACE = 200
const MAX_PROFILES = 100
const MAX_BINDINGS = 200
const MAX_WORKSPACE_PATH = 2000
const MAX_SESSION_ENTRIES = 60
const MAX_SESSION_ID = 200
const MAX_STAGED = 8
const MAX_CAPTURE_BYTES = 900000
const PERSIST_SESSIONS = 4
// How long the catalog write is debounced after a capture is materialized.
// Only a materialized (opened panel) capture is ever written, so this bounds
// disk traffic to roughly one write per visible polling window.
const PERSIST_DEBOUNCE_MS = Number(process.env.DSH_CONTEXT_PRESETS_PERSIST_MS) || 5000
const SKILLS_TTL_MS = 30000
// Global inventory staleness: the panel may be opened long after startup, and
// live agents/tools/skills change. Refresh on demand instead of trusting a
// catalog written by an older process forever.
const INVENTORY_TTL_MS = 30000
const RISK_CONTEXTS = new Set(['working-directory:current', 'sandbox:policy', 'approval:policy'])

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

const clampText = (value) => {
  const text = typeof value === 'string' ? value : ''
  return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text
}

/**
 * Canonical spelling used by workspace bindings. The workspace registry stores
 * a realpath, while a session header may repeat the same directory with another
 * separator or trailing slash; normalizing here keeps exact matching readable
 * and lets a manually typed Windows path match the registry spelling.
 */
function normalizeWorkspacePath(value) {
  if (typeof value !== 'string') return ''
  let path = value.trim()
  if (path.length === 0 || path.length > MAX_WORKSPACE_PATH) return ''
  const unc = path.startsWith('//') || path.startsWith('\\\\')
  path = path.replace(/\\/g, '/')
  if (!unc) path = path.replace(/\/{2,}/g, '/')
  if (path.length > 1) path = path.replace(/\/+$/, '')
  if (path === '') path = unc ? '//' : '/'
  if (/^[A-Za-z]:$/.test(path)) path += '/'
  return path
}

/** Matching key: Windows-style paths are case-insensitive, POSIX paths are not. */
function workspacePathKey(value) {
  const path = normalizeWorkspacePath(value)
  if (path.startsWith('//') || /^[A-Za-z]:\//.test(path)) return path.toLowerCase()
  return path
}

const readSelection = (agent) => {
  try {
    if (agent && agent.model && typeof agent.model.current === 'function') return agent.model.current()
  } catch (error) { /* model service is optional */ }
  return null
}

function hasHumanMessages(messages) {
  if (!Array.isArray(messages)) return false
  for (const message of messages) {
    const source = message && message.source
    if (source && source.kind === 'user') return true
  }
  return false
}

function hasHumanHistory(session) {
  try {
    const nodes = session && session.surface && Array.isArray(session.surface.nodes) ? session.surface.nodes : []
    for (const seq of nodes) {
      const event = typeof session.eventAt === 'function' ? session.eventAt(seq) : null
      if (event && event.type === 'user/message' && event.data && event.data.source && event.data.source.kind === 'user') return true
    }
  } catch (error) { /* the surface is optional during creation */ }
  return false
}

function selectionForSession(ctx, sessionId) {
  let agent = null
  try {
    const registry = ctx && ctx.agents ? ctx.agents : (typeof ctx.get === 'function' ? ctx.get('agents') : null)
    agent = registry && typeof registry.get === 'function' ? registry.get(sessionId) : null
  } catch (error) { /* registry is optional for diagnostics */ }
  const current = readSelection(agent)
  if (isObject(current) && typeof current.model === 'string') return current
  try {
    const projections = typeof ctx.get === 'function' ? ctx.get('sessionProjections') : null
    const session = agent && agent.session ? agent.session : null
    if (projections && session && typeof projections.snapshot === 'function') {
      let cut = null
      try { cut = projections.snapshot(session, ['modelSelection']) } catch (error) { cut = projections.snapshot(session) }
      const value = cut && cut.values ? cut.values.modelSelection : null
      const pending = value && value.pending
      if (isObject(pending) && typeof pending.model === 'string') return pending
      const next = value && (value.next || value.lastUsed)
      if (isObject(next) && typeof next.model === 'string') return next
    }
  } catch (error) { /* projection is optional */ }
  return null
}

function rpcSelection(body) {
  const value = isObject(body) && isObject(body.selection) ? body.selection : null
  if (!isObject(value) || typeof value.model !== 'string' || value.model.length === 0) return null
  const selection = { model: value.model }
  if (typeof value.provider === 'string' && value.provider.length > 0) selection.provider = value.provider
  return selection
}

function interpolate(text, variables) {
  if (typeof text !== 'string' || text.length === 0) return ''
  if (!isObject(variables)) return text
  return text.replace(/\{\{([a-z][a-z0-9_]*)\}\}/g, (match, key) => {
    const value = variables[key]
    return typeof value === 'string' ? value : match
  })
}

function groupOf(channel, name) {
  if (channel === 'messages') return name
  if (channel === 'skills') return 'skills'
  if (channel === 'tools') {
    if (name.startsWith('mcp__')) return 'mcp'
    const head = name.split('_')[0]
    return head.length > 0 ? head : 'core'
  }
  const head = name.split(':')[0]
  return head.length > 0 ? head : 'other'
}

// First-party prompt namespaces. Tool provenance is not exposed by the host
// (`tools.schemas()` whitelists only name/description/parameters), so tools are
// attributed by the MCP naming convention and otherwise default to the host.
// This deliberately carries no third-party product names: a plugin that wants
// a different label has to be named by the host, not guessed here.
const HOST_NAMESPACES = new Set([
  'harness', 'deployment', 'plan', 'team', 'tools', 'tool', 'context', 'ui', 'app',
  'working-directory', 'sandbox', 'approval', 'subagent',
])

function requiredContextNames(ctx, scope) {
  const names = new Set()
  try {
    const systemPrompt = ctx.systemPrompt
    if (systemPrompt && systemPrompt.layers && typeof systemPrompt.layers.merge === 'function') {
      for (const [name, provider] of systemPrompt.layers.merge(scope, (layer) => layer.contexts)) {
        if (isObject(provider) && provider.required === true) names.add(name)
      }
    }
  } catch (error) { /* host internals unavailable */ }
  return names
}

function originOf(channel, name) {
  if (channel === 'messages') return { origin: 'message', provider: name }
  if (channel === 'skills') return { origin: 'skill', provider: 'skill catalog' }
  if (channel === 'tools') {
    if (name.startsWith('mcp__')) {
      const rest = name.slice(5)
      const end = rest.indexOf('__')
      return { origin: 'mcp', provider: end > 0 ? rest.slice(0, end) : rest.split('_')[0] }
    }
    return { origin: 'builtin', provider: 'host' }
  }
  if (name.startsWith('mcp:')) return { origin: 'mcp', provider: name.slice(4) }
  if (name === 'mcp-resource-servers') return { origin: 'mcp', provider: 'mcp' }
  const head = name.split(':')[0]
  return HOST_NAMESPACES.has(head) ? { origin: 'builtin', provider: 'host' } : { origin: 'plugin', provider: head || 'plugin' }
}

const messageText = (message) => {
  const content = message && message.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    let output = ''
    for (const part of content) if (part && typeof part.text === 'string') output += part.text
    return output
  }
  if (content && typeof content.text === 'string') return content.text
  return ''
}

function messageRows(decision, step) {
  const rows = []
  const list = decision && Array.isArray(decision.messages) ? decision.messages : []
  for (const message of list) {
    const source = message && message.source
    if (!source || typeof source.kind !== 'string') continue
    const text = messageText(message)
    if (text.trim().length === 0) continue
    rows.push({
      name: source.kind,
      channel: 'messages',
      group: source.kind,
      origin: 'message',
      provider: source.kind,
      chars: text.length,
      on: true,
      overridden: false,
      text: clampText(text),
      source: clampText(text),
      step: typeof step === 'number' ? step : null,
      at: Date.now(),
    })
  }
  return rows
}

// ---------------------------------------------------------------- data model
function emptyChannel() {
  return { mode: 'all', names: [], replace: {} }
}

function emptyProfile(id, label) {
  return {
    id,
    label: label || id,
    description: '',
    sections: emptyChannel(),
    contexts: emptyChannel(),
    skills: emptyChannel(),
    tools: emptyChannel(),
    prompt: { prefix: '', suffix: '' },
  }
}

function normalizeChannel(raw) {
  const channel = emptyChannel()
  if (!isObject(raw)) return channel
  // 0.1.x could persist mode:'only'. Every state the panel can produce is an
  // exclusion list, so an 'only' channel degrades to "keep everything" rather
  // than silently inverting its meaning under the new code.
  if (raw.mode === 'except') channel.mode = 'except'
  if (Array.isArray(raw.names)) {
    const names = []
    for (const name of raw.names) {
      if (names.length >= MAX_NAMES) break
      if (typeof name !== 'string') continue
      const trimmed = name.trim()
      if (trimmed.length === 0 || names.indexOf(trimmed) >= 0) continue
      if (trimmed.length > 200) continue
      names.push(trimmed)
    }
    channel.names = names
  }
  if (isObject(raw.replace)) {
    let count = 0
    for (const [key, value] of Object.entries(raw.replace)) {
      if (count >= MAX_REPLACE) break
      if (typeof key !== 'string' || key.trim().length === 0 || key.length > 200) continue
      if (typeof value !== 'string') continue
      channel.replace[key.trim()] = clampText(value)
      count += 1
    }
  }
  // An empty exclusion list excludes nothing, so it is just "all".
  if (channel.mode === 'except' && channel.names.length === 0) channel.mode = 'all'
  if (channel.mode === 'all') channel.names = []
  return channel
}

function normalizeProfile(raw, fallbackId) {
  const id = isObject(raw) && typeof raw.id === 'string' && raw.id.trim().length > 0 ? raw.id.trim() : fallbackId
  const profile = emptyProfile(id, isObject(raw) && typeof raw.label === 'string' ? raw.label.trim() : id)
  if (!isObject(raw)) return profile
  if (typeof raw.description === 'string') profile.description = raw.description.slice(0, 4000)
  profile.sections = normalizeChannel(raw.sections)
  profile.contexts = normalizeChannel(raw.contexts)
  profile.skills = normalizeChannel(raw.skills)
  profile.tools = normalizeChannel(raw.tools)
  if (isObject(raw.prompt)) {
    if (typeof raw.prompt.prefix === 'string') profile.prompt.prefix = clampText(raw.prompt.prefix)
    if (typeof raw.prompt.suffix === 'string') profile.prompt.suffix = clampText(raw.prompt.suffix)
  }
  return profile
}

const EMPTY_TOTALS = { sections: 0, contexts: 0, tools: 0, skills: 0, messages: 0, all: 0 }
const EMPTY_HOST = { system: null, tools: null, messages: null, window: null }

function normalizeCapture(raw) {
  if (!isObject(raw) || !Array.isArray(raw.sections)) return null
  const capture = { ...raw }
  for (const key of ['contexts', 'tools', 'skills', 'messages']) {
    if (!Array.isArray(capture[key])) capture[key] = []
  }
  for (const key of ['sections', 'contexts', 'tools', 'skills', 'messages']) {
    capture[key] = capture[key].filter(isObject)
  }
  if (!isObject(capture.totals)) capture.totals = { ...EMPTY_TOTALS }
  if (!isObject(capture.host)) capture.host = { ...EMPTY_HOST }
  return capture
}

function normalizeBindings(raw, profiles) {
  const bindings = []
  if (!Array.isArray(raw)) return bindings
  for (const binding of raw) {
    if (!isObject(binding)) continue
    const model = typeof binding.model === 'string' && binding.model.trim().length > 0 ? binding.model.trim().slice(0, 500) : '*'
    const profile = typeof binding.profile === 'string' ? binding.profile.trim() : ''
    if (profile.length === 0 || !profiles[profile]) continue
    bindings.push({
      id: typeof binding.id === 'string' && binding.id.length > 0 ? binding.id : 'b' + Math.random().toString(36).slice(2, 10),
      model,
      profile,
    })
    if (bindings.length >= MAX_BINDINGS) break
  }
  return bindings
}

function normalizeWorkspaceBindings(raw, profiles) {
  const bindings = []
  if (!Array.isArray(raw)) return bindings
  const seen = new Set()
  for (const binding of raw) {
    if (!isObject(binding)) continue
    const path = normalizeWorkspacePath(binding.path)
    if (path.length === 0) continue
    const key = workspacePathKey(path)
    if (seen.has(key)) continue
    const profile = typeof binding.profile === 'string' ? binding.profile.trim() : ''
    if (profile.length === 0 || !profiles[profile]) continue
    seen.add(key)
    bindings.push({
      id: typeof binding.id === 'string' && binding.id.length > 0 ? binding.id : 'w' + Math.random().toString(36).slice(2, 10),
      path,
      profile,
    })
    if (bindings.length >= MAX_BINDINGS) break
  }
  return bindings
}

/** One retention policy for the pinned-session map. */
function trimSessions(state) {
  const entries = Object.entries(state.sessions)
  if (entries.length <= MAX_SESSION_ENTRIES) return
  entries.sort((left, right) => (Number(right[1].at) || 0) - (Number(left[1].at) || 0))
  for (const [id] of entries.slice(MAX_SESSION_ENTRIES)) delete state.sessions[id]
}

function normalizeState(raw) {
  const state = { version: STATE_VERSION, defaultProfile: 'default', profiles: {}, bindings: [], workspaceBindings: [], sessions: {} }
  // Refuse a state document from a newer plugin instead of silently coercing it
  // back to this format on the next write.
  const version = isObject(raw) ? Number(raw.version) : NaN
  if (Number.isFinite(version) && version > STATE_VERSION) {
    console.warn('[context-presets] state.json version ' + version + ' is newer than ' + STATE_VERSION + '; starting from defaults')
    raw = null
  }
  if (isObject(raw) && isObject(raw.profiles)) {
    for (const [id, value] of Object.entries(raw.profiles)) {
      if (typeof id !== 'string' || id.length === 0 || id.length > 80) continue
      if (Object.keys(state.profiles).length >= MAX_PROFILES) break
      state.profiles[id] = normalizeProfile(value, id)
    }
  }
  if (Object.keys(state.profiles).length === 0) {
    state.profiles.default = emptyProfile('default', 'Default')
  }
  if (isObject(raw) && Array.isArray(raw.bindings)) {
    state.bindings = normalizeBindings(raw.bindings, state.profiles)
  }
  if (isObject(raw) && Array.isArray(raw.workspaceBindings)) {
    state.workspaceBindings = normalizeWorkspaceBindings(raw.workspaceBindings, state.profiles)
  }
  if (isObject(raw) && isObject(raw.sessions)) {
    for (const [sessionId, value] of Object.entries(raw.sessions)) {
      if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > MAX_SESSION_ID) continue
      if (!isObject(value) || typeof value.profile !== 'string') continue
      // Sessions follow the live profile by name. v1 documents also carried a
      // frozen copy of the profile; it is intentionally dropped on load so a
      // frequently edited preset does not multiply through every session.
      const entry = { profile: value.profile, mode: value.mode === 'manual' ? 'manual' : 'auto', at: Number.isFinite(value.at) ? value.at : Date.now() }
      if (typeof value.provider === 'string' && value.provider.length > 0) entry.provider = value.provider.slice(0, 200)
      if (typeof value.model === 'string' && value.model.length > 0) entry.model = value.model.slice(0, 500)
      state.sessions[sessionId] = entry
    }
  }
  if (typeof raw?.defaultProfile === 'string' && state.profiles[raw.defaultProfile]) state.defaultProfile = raw.defaultProfile
  else state.defaultProfile = Object.keys(state.profiles)[0]
  for (const binding of state.bindings) if (!state.profiles[binding.profile]) binding.profile = state.defaultProfile
  for (const binding of state.workspaceBindings) if (!state.profiles[binding.profile]) binding.profile = state.defaultProfile
  for (const [sessionId, value] of Object.entries(state.sessions)) {
    if (value.profile !== 'auto' && !state.profiles[value.profile]) delete state.sessions[sessionId]
  }
  trimSessions(state)
  return state
}

// ---------------------------------------------------------------- policy
// Channel exclusions are exact entry names. The panel only ever records names
// it saw, so wildcards and an "only" allow-list were unreachable capability;
// model bindings keep their wildcard matcher because that one has a UI.
function channelAllows(channel, name) {
  if (!isObject(channel) || channel.mode !== 'except') return true
  return !(Array.isArray(channel.names) ? channel.names : []).includes(name)
}

function channelText(channel, name, original) {
  if (!isObject(channel) || !isObject(channel.replace)) return original
  const replacement = channel.replace[name]
  return typeof replacement === 'string' ? replacement : original
}

function selectDeny(channel, names) {
  if (!isObject(channel) || channel.mode !== 'except') return []
  return names.filter((name) => channel.names.includes(name))
}

// Insert into an already canonical (order, then name) section list. The host
// sorts before the waterfall and never sorts again, so unshift/push would put a
// preset persona outside the placement its order declares.
function insertSectionOrdered(sections, section) {
  const order = Number.isFinite(section.order) ? section.order : 0
  const name = typeof section.name === 'string' ? section.name : ''
  let at = sections.findIndex((entry) => {
    if (!isObject(entry)) return false
    const entryOrder = Number.isFinite(entry.order) ? entry.order : 0
    if (entryOrder !== order) return entryOrder > order
    return typeof entry.name === 'string' && entry.name > name
  })
  if (at < 0) at = sections.length
  sections.splice(at, 0, section)
}

function applyProfile(assembly, profile) {
  const variables = assembly.variables
  const sections = []
  for (const section of assembly.sections || []) {
    if (!isObject(section) || typeof section.name !== 'string') continue
    if (!channelAllows(profile.sections, section.name)) continue
    const text = channelText(profile.sections, section.name, typeof section.text === 'string' ? section.text : '')
    sections.push(text === section.text ? section : { ...section, text })
  }
  // Resolve the variables this layer knows here, then keep interpolate:false so
  // an unknown {{group}} the user typed stays literal instead of making
  // renderPrompt throw. This keeps {{model}} and friends usable in a persona.
  const rawPrefix = typeof profile.prompt.prefix === 'string' ? profile.prompt.prefix.trim() : ''
  const rawSuffix = typeof profile.prompt.suffix === 'string' ? profile.prompt.suffix.trim() : ''
  const prefix = interpolate(rawPrefix, variables)
  const suffix = interpolate(rawSuffix, variables)
  if (prefix.length > 0) {
    const index = sections.findIndex((section) => section.name === 'deployment:persona-prefix')
    if (index >= 0) sections[index] = { ...sections[index], text: prefix, interpolate: false }
    else insertSectionOrdered(sections, { name: 'deployment:persona-prefix', order: 0, text: prefix, interpolate: false })
  }
  if (suffix.length > 0) {
    const index = sections.findIndex((section) => section.name === 'deployment:persona-suffix')
    if (index >= 0) sections[index] = { ...sections[index], text: suffix, interpolate: false }
    else insertSectionOrdered(sections, { name: 'deployment:persona-suffix', order: 10200, text: suffix, interpolate: false })
  }
  const contexts = []
  for (const context of assembly.contexts || []) {
    if (!isObject(context) || typeof context.name !== 'string') continue
    if (!channelAllows(profile.contexts, context.name)) continue
    const text = channelText(profile.contexts, context.name, typeof context.text === 'string' ? context.text : '')
    contexts.push(text === context.text ? context : { ...context, text })
  }
  return { ...assembly, sections, contexts }
}

// ---------------------------------------------------------------- store
function dataHome() {
  const configured = process.env.DSH_HOME
  if (typeof configured === 'string' && configured.trim().length > 0) return resolvePath(configured)
  return join(homedir(), '.dsh')
}

const statePath = () => join(dataHome(), 'context-presets', 'state.json')
const LOCK_STALE_MS = 10000
const LOCK_ATTEMPTS = 12

class Store {
  constructor(ctx) {
    this.ctx = ctx
    this.state = null
    this.readyPromise = null
    this.chain = Promise.resolve()
    this.stamp = null
    this.futureVersion = false
    this.rev = 0
    // A session's workspace never changes, and resolving it through the
    // workspace registry costs a realpath; keep the successful answer.
    this.workspacePaths = new Map()
  }

  revision() {
    return this.rev
  }

  bump() {
    this.rev += 1
  }

  async ready() {
    if (this.state !== null) return this.state
    if (this.readyPromise !== null) return this.readyPromise
    this.readyPromise = (async () => {
      await this.refresh()
      if (this.state === null) {
        this.state = normalizeState(null)
        this.bump()
      }
      return this.state
    })()
    return this.readyPromise
  }

  /**
   * Re-read state.json when it changed on disk. Two DSH instances can share one
   * $DSH_HOME (web + desktop); always starting a mutation from the latest file
   * keeps one instance from replacing the other's edits with stale memory.
   */
  async refresh() {
    const path = statePath()
    let info = null
    try {
      info = await stat(path)
    } catch (error) {
      if (error && error.code !== 'ENOENT') console.warn('[context-presets] state stat failed', error)
    }
    if (info === null) {
      this.stamp = null
      if (this.state === null) {
        this.state = normalizeState(null)
        this.bump()
      }
      return
    }
    const stamp = info.mtimeMs + ':' + info.size
    if (this.state !== null && this.stamp === stamp) return
    let raw = null
    try {
      raw = JSON.parse(await readFile(path, 'utf8'))
    } catch (error) {
      console.warn('[context-presets] state read failed', error)
      raw = null
    }
    const version = isObject(raw) ? Number(raw.version) : NaN
    if (Number.isFinite(version) && version > STATE_VERSION) {
      // Never coerce a newer document back to this format on the next write.
      this.futureVersion = true
      this.stamp = stamp
      console.warn('[context-presets] state.json version ' + version + ' is newer than ' + STATE_VERSION + '; refusing to overwrite it')
      if (this.state === null) {
        this.state = normalizeState(null)
        this.bump()
      }
      return
    }
    this.futureVersion = false
    const needsMigration = isObject(raw) && (Number(raw.version) < STATE_VERSION
      || Object.values(isObject(raw.sessions) ? raw.sessions : {}).some((value) => isObject(value) && isObject(value.snapshot)))
    this.state = normalizeState(raw)
    this.stamp = stamp
    this.bump()
    if (needsMigration) {
      // Rewrite an older document (frozen v1 snapshots, v2 without workspace
      // bindings) as v3 without waiting for the next panel edit. The lock/refresh
      // in mutate() keeps this safe when two DSH instances share the file.
      setTimeout(() => { this.mutate(() => {}).catch((error) => console.warn('[context-presets] state migration failed', error)) }, 0)
    }
  }

  /** Cross-process, best-effort exclusive write lock, with a stale-lock timeout. */
  async acquireLock() {
    const path = statePath() + '.lock'
    try {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    } catch (error) {
      console.warn('[context-presets] state directory unavailable; writing without a lock', error)
      return null
    }
    for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt += 1) {
      let handle = null
      try {
        handle = await open(path, 'wx', 0o600)
      } catch (error) {
        if (error && error.code !== 'EEXIST') {
          console.warn('[context-presets] state lock failed; writing without it', error)
          return null
        }
      }
      if (handle !== null) {
        try { await handle.writeFile(String(process.pid)) } catch (error) { /* diagnostic only */ }
        try { await handle.close() } catch (error) { /* the lock is still ours */ }
        return async () => {
          try { await unlink(path) } catch (error) { /* already gone */ }
        }
      }
      try {
        const info = await stat(path)
        if (Date.now() - info.mtimeMs > LOCK_STALE_MS) {
          await unlink(path)
          continue
        }
      } catch (error) { /* another process released it */ }
      await new Promise((resolve) => setTimeout(resolve, 25 + attempt * 15))
    }
    console.warn('[context-presets] state lock is busy; writing without it')
    return null
  }

  mutate(fn) {
    const run = async () => {
      await this.ready()
      const release = await this.acquireLock()
      try {
        await this.refresh()
        if (this.futureVersion) throw new Error('state.json was written by a newer dsh-context-presets; refusing to overwrite it')
        const result = fn(this.state)
        await this.persist()
        this.bump()
        return result
      } finally {
        if (release !== null) await release()
      }
    }
    const task = this.chain.then(run, run)
    this.chain = task.then(() => undefined, () => undefined)
    return task
  }

  async persist() {
    if (this.futureVersion) throw new Error('state.json was written by a newer dsh-context-presets; refusing to overwrite it')
    const path = statePath()
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    const text = JSON.stringify(this.state, null, 2) + '\n'
    const temporary = path + '.tmp-' + process.pid + '-' + Date.now()
    try {
      await writeFile(path + '.bak', await readFile(path, 'utf8'), { encoding: 'utf8', mode: 0o600 })
    } catch (error) {
      // first write: nothing to keep
    }
    await writeFile(temporary, text, { encoding: 'utf8', mode: 0o600 })
    await rename(temporary, path)
    try {
      const info = await stat(path)
      this.stamp = info.mtimeMs + ':' + info.size
    } catch (error) {
      this.stamp = null
    }
  }

  sessionFor(sessionId) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return null
    try {
      const registry = this.ctx && this.ctx.agents ? this.ctx.agents : (typeof this.ctx.get === 'function' ? this.ctx.get('agents') : null)
      const agent = registry && typeof registry.get === 'function' ? registry.get(sessionId) : null
      return agent && agent.session ? agent.session : null
    } catch (error) { /* registry is optional */ }
    return null
  }

  /**
   * The canonical directory this session belongs to, preferring the workspace
   * registry (which already realpaths it) and falling back to the session
   * header's cwd when the directory is unowned or the service is unavailable.
   */
  async workspacePathFor(sessionId, session) {
    const key = typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : ''
    if (key.length > 0 && this.workspacePaths.has(key)) return this.workspacePaths.get(key)
    const target = isObject(session) ? session : this.sessionFor(key)
    const header = target && isObject(target.header) ? target.header : null
    const cwd = header && typeof header.cwd === 'string' ? header.cwd.trim() : ''
    if (cwd.length === 0) return null
    let path = normalizeWorkspacePath(cwd)
    let canonical = false
    const registry = (() => {
      try { return this.ctx && typeof this.ctx.get === 'function' ? this.ctx.get('workspaceRegistry') : null } catch (error) { return null }
    })()
    try {
      if (registry && typeof registry.list === 'function') {
        // Membership survives a temporarily missing directory, and a workspace
        // path is already canonical, so prefer the registry's own records.
        const workspaces = registry.list()
        const pathKey = workspacePathKey(cwd)
        const workspace = workspaces.find((entry) => isObject(entry) && key.length > 0 && Array.isArray(entry.sessionIds) && entry.sessionIds.includes(key))
          || workspaces.find((entry) => isObject(entry) && workspacePathKey(entry.path) === pathKey)
        const known = workspace && typeof workspace.path === 'string' ? normalizeWorkspacePath(workspace.path) : ''
        if (known.length > 0) {
          path = known
          canonical = true
        }
      }
    } catch (error) { /* registry listing is optional */ }
    try {
      if (!canonical && registry && typeof registry.resolveByPath === 'function') {
        const workspace = await registry.resolveByPath(cwd)
        const resolved = workspace && typeof workspace.path === 'string' ? normalizeWorkspacePath(workspace.path) : ''
        if (resolved.length > 0) {
          path = resolved
          canonical = true
        }
      }
    } catch (error) { /* the directory may be unregistered or missing */ }
    if (path.length === 0) return null
    // Cache only a registry answer: an unregistered directory's header spelling
    // may differ from the realpath a later registration would produce.
    if (key.length > 0 && canonical) {
      this.workspacePaths.set(key, path)
      if (this.workspacePaths.size > MAX_SESSION_ENTRIES * 4) this.workspacePaths.delete(this.workspacePaths.keys().next().value)
    }
    return path
  }

  /** The profile a workspace binding selects, or null when this directory has none. */
  workspaceBindingFor(workspacePath) {
    const path = normalizeWorkspacePath(workspacePath)
    if (path.length === 0) return null
    const key = workspacePathKey(path)
    const state = this.state
    const bindings = state && Array.isArray(state.workspaceBindings) ? state.workspaceBindings : []
    const binding = bindings.find((entry) => workspacePathKey(entry.path) === key)
    if (!binding || !state.profiles[binding.profile]) return null
    return binding.profile
  }

  /**
   * Resolution order: manual override is applied by the caller, then the
   * workspace binding, then the provider/model binding, then the default.
   */
  resolveFor(selection, workspacePath) {
    const byWorkspace = this.workspaceBindingFor(workspacePath)
    if (byWorkspace !== null) return byWorkspace
    return this.resolveByBinding(selection)
  }

  /** Auto resolution for one session, including its workspace binding. */
  async resolveAuto(sessionId, selection) {
    await this.ready()
    const workspacePath = await this.workspacePathFor(sessionId)
    return this.resolveFor(selection, workspacePath)
  }

  resolveByBinding(selection) {
    const state = this.state
    if (isObject(selection) && typeof selection.model === 'string') {
      const model = selection.model
      const exact = state.bindings.find((binding) => binding.model === model)
      if (exact && state.profiles[exact.profile]) return exact.profile
      const prefix = state.bindings.find((binding) => binding.model.length > 1 && binding.model.endsWith('*') && model.startsWith(binding.model.slice(0, -1)))
      if (prefix && state.profiles[prefix.profile]) return prefix.profile
      const any = state.bindings.find((binding) => binding.model === '*')
      if (any && state.profiles[any.profile]) return any.profile
    }
    return state.defaultProfile
  }

  /** The live profile a session follows, or the profile a first send would resolve. */
  async profileFor(sessionId, selection, workspacePath) {
    await this.ready()
    const state = this.state
    const session = typeof sessionId === 'string' && sessionId.length > 0 ? state.sessions[sessionId] : undefined
    if (isObject(session) && typeof session.profile === 'string' && state.profiles[session.profile]) return state.profiles[session.profile]
    const path = workspacePath === undefined ? await this.workspacePathFor(sessionId) : workspacePath
    const id = this.resolveFor(selection, path)
    return state.profiles[id] || state.profiles[state.defaultProfile]
  }

  /**
   * The profile a step must use. An auto session follows an explicit model
   * switch immediately, so a step never runs with the preset of the model it
   * just left; the async session/event handler only keeps the UI and later steps current.
   */
  async profileForStep(sessionId, selection) {
    await this.ready()
    const session = typeof sessionId === 'string' && sessionId.length > 0 ? this.state.sessions[sessionId] : undefined
    if (isObject(session) && session.mode === 'auto'
      && isObject(selection) && typeof selection.model === 'string'
      && typeof session.model === 'string' && session.model !== selection.model) {
      return this.repin(sessionId, selection)
    }
    return this.profileFor(sessionId, selection)
  }

  /** Re-resolve an auto session after an explicit model switch; manual stays fixed. */
  async repin(sessionId, selection, workspacePath) {
    await this.ready()
    const existing = this.state.sessions[sessionId]
    if (!isObject(existing) || typeof existing.profile !== 'string') return this.profileFor(sessionId, selection)
    if (existing.mode === 'manual') return this.profileFor(sessionId, selection)
    const path = workspacePath === undefined ? await this.workspacePathFor(sessionId) : workspacePath
    return this.mutate((state) => {
      const current = state.sessions[sessionId]
      if (!isObject(current) || typeof current.profile !== 'string' || current.mode === 'manual') {
        return isObject(current) && state.profiles[current.profile] ? state.profiles[current.profile] : state.profiles[state.defaultProfile]
      }
      const profileId = this.resolveFor(selection, path)
      const chosen = state.profiles[profileId] || state.profiles[state.defaultProfile]
      state.sessions[sessionId] = {
        profile: chosen.id,
        mode: 'auto',
        provider: selection && typeof selection.provider === 'string' ? selection.provider : null,
        model: selection && typeof selection.model === 'string' ? selection.model : null,
        at: Date.now(),
      }
      trimSessions(state)
      return chosen
    })
  }

  /** Lock one session to a profile name; edits to that profile apply on the next step. */
  async pin(sessionId, selection) {
    await this.ready()
    const existing = this.state.sessions[sessionId]
    if (isObject(existing) && typeof existing.profile === 'string' && this.state.profiles[existing.profile]) {
      return this.state.profiles[existing.profile]
    }
    const path = await this.workspacePathFor(sessionId)
    return this.mutate((state) => {
      const current = state.sessions[sessionId]
      const profileId = isObject(current) && typeof current.profile === 'string' && current.profile !== 'auto' && state.profiles[current.profile]
        ? current.profile
        : this.resolveFor(selection, path)
      const chosen = state.profiles[profileId] || state.profiles[state.defaultProfile]
      state.sessions[sessionId] = {
        profile: chosen.id,
        mode: isObject(current) && current.mode === 'manual' ? 'manual' : 'auto',
        provider: selection && typeof selection.provider === 'string' ? selection.provider : null,
        model: selection && typeof selection.model === 'string' ? selection.model : null,
        at: Date.now(),
      }
      trimSessions(state)
      return chosen
    })
  }
}

// ---------------------------------------------------------------- capture
function createCaptureStore(ctx) {
  // The newest step per session, staged by the waterfall. Only the newest is
  // kept: the panel can only show the last step, and a recent-steps history was
  // never read by any endpoint.
  const staged = new Map()
  // Materialized (or disk-loaded) captures, insertion order is LRU order.
  const built = new Map()
  const messagesBySession = new Map()
  const skillsBySession = new Map()
  const diskCaptures = new WeakSet()
  let globalCapture = null
  let loaded = false
  let scanning = false
  let timer = null
  let inventoryTimer = null
  let rev = 0

  const catalogPath = () => join(dataHome(), 'context-presets', 'catalog.json')
  const bump = () => { rev += 1 }
  const revision = () => rev

  const trimBuilt = () => {
    while (built.size > MAX_STAGED) {
      const oldest = built.keys().next().value
      built.delete(oldest)
      skillsBySession.delete(oldest)
    }
  }

  const load = async () => {
    if (loaded) return
    loaded = true
    try {
      const raw = JSON.parse(await readFile(catalogPath(), 'utf8'))
      if (!isObject(raw) || raw.version !== CATALOG_VERSION || !isObject(raw.sessions)) return
      for (const [sessionId, capture] of Object.entries(raw.sessions)) {
        if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > MAX_SESSION_ID) continue
        const normalized = normalizeCapture(capture)
        if (normalized === null) continue
        diskCaptures.add(normalized)
        built.delete(sessionId)
        built.set(sessionId, normalized)
        trimBuilt()
      }
      globalCapture = normalizeCapture(raw.global)
      if (globalCapture !== null) diskCaptures.add(globalCapture)
      bump()
    } catch (error) { /* no persisted catalog */ }
  }

  const hostInfo = (session) => {
    const info = { system: null, tools: null, messages: null, window: null }
    try {
      const projections = ctx.get('sessionProjections')
      if (session && projections && typeof projections.snapshot === 'function') {
        const cut = projections.snapshot(session, ['contextBreakdown'])
        const raw = cut && cut.values ? cut.values.contextBreakdown : null
        if (raw) {
          const system = Math.max(0, Math.round(Number(raw.systemTokens) || 0))
          const tools = Math.max(0, Math.round(Number(raw.toolsTokens) || 0))
          const messages = Math.max(0, Math.round(Number(raw.messageTokens) || 0))
          if (system + tools + messages > 0) {
            info.system = system
            info.tools = tools
            info.messages = messages
          }
        }
      }
    } catch (error) { /* projection is optional */ }
    try {
      const meter = ctx.get('tokenMeter')
      if (session && meter && typeof meter.contextPressure === 'function') {
        const pressure = meter.contextPressure(session) || {}
        const window = Number(pressure.contextWindow)
        if (Number.isFinite(window) && window > 0) info.window = Math.round(window)
      }
    } catch (error) { /* meter is optional */ }
    return info
  }

  /** Deduplicated skill summaries; the host caches collection, and this TTL
   * keeps a 30 s panel poll from re-entering it on every materialize. */
  const skillSummaries = async (agent, sessionId) => {
    const cached = skillsBySession.get(sessionId)
    if (cached && Date.now() - cached.at < SKILLS_TTL_MS) return cached.list
    const service = ctx.get('skills')
    const options = { scope: agent }
    const cwd = agent && agent.session && agent.session.header ? agent.session.header.cwd : null
    if (typeof cwd === 'string' && cwd.length > 0) options.cwd = cwd
    let list = []
    if (service && typeof service.list === 'function') {
      try { list = (await service.list(options)) || [] } catch (error) { list = [] }
    }
    skillsBySession.set(sessionId, { at: Date.now(), list })
    return list
  }

  const rowOf = (source, channel, appliedByName, variables) => {
    const name = String(source && source.name ? source.name : '')
    const sourceText = interpolate(source && typeof source.text === 'string' ? source.text : '', variables)
    const applied = appliedByName.get(name)
    const on = applied !== undefined
    const effective = on ? interpolate(typeof applied.text === 'string' ? applied.text : '', variables) : sourceText
    const origin = originOf(channel, name)
    return {
      name,
      channel,
      group: groupOf(channel, name),
      origin: origin.origin,
      provider: origin.provider,
      chars: effective.length,
      on,
      present: true,
      blocked: !on,
      overridden: applied !== undefined && applied.text !== source.text,
      text: clampText(effective),
      source: clampText(sourceText),
    }
  }

  const build = (entry, skillList) => {
    const { profile, pristine, applied, session } = entry
    const variables = isObject(applied.variables) ? applied.variables : {}
    // The executor, not the preset, decides whether tool schemas are sent: read
    // the pristine assembly so disabling tools:sdk no longer reclassifies a PTC
    // session as native and re-counts every tool schema it does not send.
    const ptc = (pristine.sections || []).some((section) => section && section.name === 'tools:sdk')
    const appliedSections = new Map((applied.sections || []).map((section) => [section.name, section]))
    const appliedContexts = new Map((applied.contexts || []).map((context) => [context.name, context]))
    const sections = (pristine.sections || []).filter(isObject).map((section) => rowOf(section, 'sections', appliedSections, variables))
    const contexts = (pristine.contexts || []).filter(isObject).map((context) => rowOf(context, 'contexts', appliedContexts, variables))
    // A scoped shadow makes the assembly already carry the replacement, so the
    // pristine/applied comparison can no longer see the edit.
    for (const row of contexts) {
      if (isObject(profile.contexts) && isObject(profile.contexts.replace) && Object.prototype.hasOwnProperty.call(profile.contexts.replace, row.name)) row.overridden = true
      if (entry.contextOriginals instanceof Map) {
        const original = entry.contextOriginals.get(row.name)
        if (typeof original === 'string' && original.length > 0) row.source = clampText(original)
      }
    }
    // Host-required and environment-fact contexts carry a risk flag so the panel can warn
    // before the entry is disabled or rewritten.
    const riskContexts = requiredContextNames(ctx, entry.scope)
    for (const row of contexts) {
      if (riskContexts.has(row.name) || RISK_CONTEXTS.has(row.name)) row.risk = true
    }
    // Persona prefix/suffix this layer added are not in the pristine list.
    for (const section of applied.sections || []) {
      if (!isObject(section)) continue
      if (sections.some((row) => row.name === section.name)) continue
      const text = interpolate(typeof section.text === 'string' ? section.text : '', variables)
      const origin = originOf('sections', section.name)
      sections.push({ name: section.name, channel: 'sections', group: groupOf('sections', section.name), origin: origin.origin, provider: origin.provider, chars: text.length, on: true, present: true, blocked: false, overridden: true, text: clampText(text), source: '' })
    }
    const toolMap = new Map()
    let visibleTools = null
    const stepDefinitions = Array.isArray(entry.toolDefinitions) ? entry.toolDefinitions : null
    if (stepDefinitions !== null) {
      visibleTools = new Set(stepDefinitions.map((tool) => String(tool && tool.name ? tool.name : '')))
    }
    try {
      for (const tool of ctx.tools.schemas() || []) toolMap.set(tool.name, tool)
    } catch (error) { /* global view is optional */ }
    try {
      // The agent view decides whether a row is actually present. Inspect the
      // registered definitions rather than the step's toolSet: a capture is
      // materialized after the step, when that selection may already be closed.
      const scoped = ctx.tools.schemas(entry.scope) || []
      if (visibleTools === null) visibleTools = new Set(scoped.map((tool) => String(tool && tool.name ? tool.name : '')))
      for (const tool of scoped) toolMap.set(tool.name, tool)
    } catch (error) { /* agent view is optional */ }
    // Preset-scoped tools may no longer be registered when the capture is
    // materialized; the step-time definitions keep the row and its text.
    for (const tool of stepDefinitions || []) {
      if (tool && typeof tool.name === 'string' && !toolMap.has(tool.name)) toolMap.set(tool.name, tool)
    }
    const tools = []
    // The step's admitted set is what the model could actually call; without it
    // (diagnostic assemblies) every visible tool counts as included.
    const admitted = entry.admitted instanceof Set ? entry.admitted : null
    for (const tool of toolMap.values()) {
      const name = String(tool && tool.name ? tool.name : '')
      const text = JSON.stringify(tool)
      const origin = originOf('tools', name)
      const blocked = entry.denied instanceof Set && entry.denied.has(name)
      // present = registered for this agent; on = actually included this step.
      // A global-only or conditionally unavailable tool is present=false or
      // admitted=false, which the session view reports as "not included"
      // instead of a failed toggle.
      const present = visibleTools !== null ? (visibleTools.has(name) || blocked) : true
      const on = present && !blocked && (admitted === null || admitted.has(name))
      tools.push({ name, channel: 'tools', group: groupOf('tools', name), origin: origin.origin, provider: origin.provider, chars: text.length, on, present, blocked, overridden: false, sent: !ptc, text: clampText(text), source: clampText(text) })
    }
    const skills = (skillList || []).map((skill) => {
      const name = String(skill.name || '')
      const hidden = skill.provider === 'dsh-context-presets' || skill.description === 'Hidden by context presets'
      // A disabled skill is shadowed by this plugin's same-name registration.
      // Keep the real catalog text from the global inventory when available so
      // the session capture does not degrade to the shadow description.
      const real = hidden && globalCapture && Array.isArray(globalCapture.skills)
        ? globalCapture.skills.find((row) => row && row.name === name && row.text && row.text.indexOf('Hidden by context presets') < 0)
        : null
      const text = real ? real.text : name + (skill.description ? ' — ' + skill.description : '')
      const on = channelAllows(profile.skills, name)
      return { name, channel: 'skills', group: 'skills', origin: 'skill', provider: real ? real.provider : (skill.provider || 'skill catalog'), chars: real ? real.chars : text.length, on, present: true, blocked: !on, overridden: false, text: clampText(text), source: clampText(real ? real.source : text) }
    })
    const messages = (entry.messages || []).map((row) => isObject(row) ? { ...row, present: true, blocked: false } : row)
    const sum = (rows) => rows.reduce((total, row) => total + (Number(row.chars) || 0), 0)
    const sectionChars = sum(sections)
    const contextChars = sum(contexts)
    const toolChars = ptc ? 0 : sum(tools.filter((row) => row.on))
    const selection = entry.modelSelection
    return {
      id: 'cap-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      at: entry.at,
      scope: 'session',
      sessionId: entry.sessionId,
      profileId: profile.id,
      provider: selection && typeof selection.provider === 'string' ? selection.provider : null,
      model: selection && typeof selection.model === 'string' ? selection.model : null,
      ptc,
      sections,
      contexts,
      tools,
      skills,
      messages,
      totals: { sections: sectionChars, contexts: contextChars, tools: toolChars, skills: sum(skills), messages: sum(messages), all: sectionChars + contextChars + toolChars },
      host: hostInfo(session),
    }
  }

  const materialize = async (sessionId) => {
    const entry = staged.get(sessionId)
    if (!entry) return built.get(sessionId) || null
    if (entry.capture !== null) return entry.capture
    if (entry.building !== null) return entry.building
    entry.building = (async () => {
      const skillList = await skillSummaries(entry.agent, sessionId)
      const capture = build(entry, skillList)
      entry.capture = capture
      entry.building = null
      built.delete(sessionId)
      built.set(sessionId, capture)
      trimBuilt()
      bump()
      schedulePersist()
      return capture
    })().catch((error) => {
      entry.building = null
      throw error
    })
    return entry.building
  }

  const truncate = (capture, caps) => {
    let cut = false
    const clip = (value, limit) => {
      if (typeof value !== 'string' || value.length <= limit) return value
      cut = true
      return value.slice(0, limit)
    }
    const row = (entry) => {
      if (!isObject(entry)) return entry
      const limit = entry.channel === 'tools' ? caps.tool : caps.text
      return { ...entry, source: clip(entry.source, caps.source), text: clip(entry.text, limit) }
    }
    const next = { ...capture }
    for (const key of ['sections', 'contexts', 'tools', 'skills', 'messages']) {
      if (Array.isArray(capture[key])) next[key] = capture[key].map(row)
    }
    if (cut) next.truncated = true
    return next
  }

  const CAPS = { source: 2000, text: 12000, tool: 6000 }
  const ZERO_CAPS = { source: 0, text: 0, tool: 0 }

  const catalogDocument = (ids, caps) => {
    const document = { version: CATALOG_VERSION, at: Date.now(), sessions: Object.create(null), global: null, truncated: false }
    let cut = false
    for (const id of ids) {
      const capture = built.get(id)
      if (!capture) continue
      if (caps === null) {
        document.sessions[id] = capture
      } else {
        const bounded = truncate(capture, caps)
        if (bounded.truncated === true) cut = true
        document.sessions[id] = bounded
      }
    }
    if (globalCapture !== null) document.global = caps === null ? globalCapture : truncate(globalCapture, caps)
    document.truncated = cut
    return document
  }

  const bytes = (document) => Buffer.byteLength(JSON.stringify(document), 'utf8')

  const boundedCatalog = () => {
    let ids = Array.from(built.keys()).slice(-PERSIST_SESSIONS)
    let document = catalogDocument(ids, null)
    if (bytes(document) <= MAX_CAPTURE_BYTES) return document
    // Over budget: one capped pass, then drop the oldest sessions, then empty
    // the text. Two fallbacks instead of the four progressive passes 0.1.x used.
    document = catalogDocument(ids, CAPS)
    document.truncated = true
    while (ids.length > 1 && bytes(document) > MAX_CAPTURE_BYTES) {
      ids = ids.slice(1)
      document = catalogDocument(ids, CAPS)
      document.truncated = true
    }
    if (bytes(document) > MAX_CAPTURE_BYTES) {
      document = catalogDocument(ids, ZERO_CAPS)
      document.truncated = true
    }
    return document
  }

  const persistNow = async () => {
    if (built.size === 0 && globalCapture === null) return
    try {
      const path = catalogPath()
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      const document = boundedCatalog()
      if (Object.keys(document.sessions).length === 0 && document.global === null) return
      const temporary = path + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
      await writeFile(temporary, JSON.stringify(document), { encoding: 'utf8', mode: 0o600 })
      await rename(temporary, path)
    } catch (error) {
      console.warn('[context-presets] catalog persist failed', error)
    }
  }

  const schedulePersist = () => {
    if (timer !== null) return
    timer = setTimeout(() => { timer = null; void persistNow() }, PERSIST_DEBOUNCE_MS)
  }

  const rescan = async () => {
    await load()
    if (scanning) return globalCapture
    scanning = true
    try {
      // The entries page must show every entry DSH knows about, not only the
      // global diagnostic scope. Assemble the global layer and every live
      // agent scope, then union tools and skills across those scopes. This is
      // what brings agent-scoped sections (file references, tool guidance),
      // plugin/MCP registrations, and workspace-specific skills into one
      // catalog.
      const sectionMap = new Map()
      const contextMap = new Map()
      const toolMap = new Map()
      const skillMap = new Map()
      let riskContexts = new Set()
      try { riskContexts = requiredContextNames(ctx, undefined) } catch (error) { riskContexts = new Set() }

      const put = (map, row) => {
        const previous = map.get(row.name)
        if (previous === undefined || row.chars > 0) map.set(row.name, row)
      }
      const sectionRow = (section, variables, scope) => {
        const name = String(section && section.name ? section.name : '')
        let raw = section && section.text
        if (typeof raw === 'function') { try { raw = raw(scope === undefined ? {} : { scope }) } catch (error) { raw = '' } }
        const text = interpolate(typeof raw === 'string' ? raw : '', variables)
        const origin = originOf('sections', name)
        return { name, channel: 'sections', group: groupOf('sections', name), origin: origin.origin, provider: origin.provider, chars: text.length, on: true, overridden: false, text: clampText(text), source: clampText(text) }
      }
      const contextRow = (entry, variables, scope) => {
        const name = String(entry && entry.name ? entry.name : '')
        let raw = entry && entry.text
        if (typeof raw === 'function') { try { raw = raw(scope === undefined ? {} : { scope }) } catch (error) { raw = '' } }
        const text = interpolate(typeof raw === 'string' ? raw : '', variables)
        const origin = originOf('contexts', name)
        return { name, channel: 'contexts', group: groupOf('contexts', name), origin: origin.origin, provider: origin.provider, chars: text.length, on: true, overridden: false, risk: riskContexts.has(name) || RISK_CONTEXTS.has(name), text: clampText(text), source: clampText(text) }
      }
      const toolRow = (tool) => {
        const name = String(tool && tool.name ? tool.name : '')
        const text = JSON.stringify(tool)
        const origin = originOf('tools', name)
        return { name, channel: 'tools', group: groupOf('tools', name), origin: origin.origin, provider: origin.provider, chars: text.length, on: true, overridden: false, sent: true, text: clampText(text), source: clampText(text) }
      }
      const skillRow = (skill, placeholder) => {
        const name = String(skill && skill.name ? skill.name : '')
        const text = placeholder === true ? name : name + (skill && skill.description ? ' — ' + skill.description : '')
        return { name, channel: 'skills', group: 'skills', origin: 'skill', provider: skill && skill.provider ? skill.provider : 'skill catalog', chars: text.length, on: true, overridden: false, text: clampText(text), source: clampText(text) }
      }
      const mergeAssembly = (assembly) => {
        if (!isObject(assembly)) return
        const variables = isObject(assembly.variables) ? assembly.variables : {}
        for (const section of assembly.sections || []) {
          if (!isObject(section) || typeof section.name !== 'string') continue
          put(sectionMap, sectionRow(section, variables))
        }
        for (const entry of assembly.contexts || []) {
          if (!isObject(entry) || typeof entry.name !== 'string') continue
          put(contextMap, contextRow(entry, variables))
        }
        for (const tool of assembly.tools || []) {
          if (!isObject(tool) || typeof tool.name !== 'string') continue
          put(toolMap, toolRow(tool))
        }
      }
      const mergeSkills = async (options) => {
        try {
          const service = ctx.get('skills')
          if (!service || typeof service.list !== 'function') return
          const list = await service.list(options)
          for (const skill of list || []) {
            if (!isObject(skill) || typeof skill.name !== 'string') continue
            // A disabled skill is replaced by this plugin's same-name shadow.
            // Keep the real entry when another scope has it; if the shadow is
            // all we can see, show the name without the shadow description.
            const shadow = skill.provider === 'dsh-context-presets' || skill.description === 'Hidden by context presets'
            if (shadow) {
              if (!skillMap.has(skill.name)) skillMap.set(skill.name, skillRow(skill, true))
              continue
            }
            put(skillMap, skillRow(skill))
          }
        } catch (error) { /* skills are optional */ }
      }
      const mergeTools = (scope) => {
        try {
          const list = scope === undefined ? ctx.tools.schemas() : ctx.tools.schemas(scope)
          for (const tool of list || []) if (isObject(tool) && typeof tool.name === 'string') put(toolMap, toolRow(tool))
        } catch (error) { /* tool schemas are optional */ }
      }
      // Registered layers include dormant agent scopes (a preset mount that is
      // not currently live), so the catalog does not depend on opening a
      // session first. This is also where plugin- and MCP-scoped prompt
      // sections/contexts that are not in the global assembly come from.
      const mergePromptLayer = (layer, scope) => {
        if (!isObject(layer)) return
        try {
          for (const section of layer.sections && typeof layer.sections.values === 'function' ? layer.sections.values() : []) {
            if (!isObject(section) || typeof section.name !== 'string' || sectionMap.has(section.name)) continue
            put(sectionMap, sectionRow(section, {}, scope))
          }
        } catch (error) { /* layer is optional */ }
        try {
          for (const entry of layer.contexts && typeof layer.contexts.values === 'function' ? layer.contexts.values() : []) {
            if (!isObject(entry) || typeof entry.name !== 'string' || contextMap.has(entry.name)) continue
            put(contextMap, contextRow(entry, {}, scope))
          }
        } catch (error) { /* layer is optional */ }
      }
      const mergeToolLayer = (layer) => {
        if (!isObject(layer) || !isObject(layer.tools)) return
        try {
          for (const [name, registration] of layer.tools.entries()) {
            const definition = registration && registration.definition
            if (!isObject(definition)) continue
            put(toolMap, toolRow({ name, description: definition.description, parameters: definition.parameters }))
          }
        } catch (error) { /* layer is optional */ }
      }

      // Global layer first; later non-empty scoped rows win the same name.
      try { mergeAssembly(await ctx.systemPrompt.assemble({})) } catch (error) { /* global assembly is optional */ }
      mergeTools(undefined)
      await mergeSkills({})

      let liveAgents = []
      try {
        const service = ctx.get('agents')
        if (service && typeof service.list === 'function') liveAgents = service.list() || []
      } catch (error) { liveAgents = [] }
      const cwds = new Set()
      for (const agent of liveAgents) {
        try { mergeAssembly(await ctx.systemPrompt.assemble({ scope: agent })) } catch (error) { /* one scope may fail */ }
        mergeTools(agent)
        const header = agent && agent.session && agent.session.header ? agent.session.header : null
        const cwd = header && typeof header.cwd === 'string' ? header.cwd : undefined
        if (cwd !== undefined) cwds.add(cwd)
        await mergeSkills(cwd === undefined ? { scope: agent } : { scope: agent, cwd })
      }
      // A live session can exist without a live agent; its workspace can still
      // contribute skills to the inventory.
      try {
        const service = ctx.get('sessions')
        for (const session of service && typeof service.list === 'function' ? service.list() : []) {
          const header = session && session.header ? session.header : null
          if (header && typeof header.cwd === 'string' && header.cwd.length > 0) cwds.add(header.cwd)
        }
      } catch (error) { /* sessions are optional */ }
      // Registered workspaces are durable, so their project skills stay in the
      // inventory even before their sessions are live again.
      try {
        const registry = ctx.get('workspaceRegistry')
        for (const workspace of registry && typeof registry.list === 'function' ? registry.list() : []) {
          const cwd = workspace && typeof workspace.path === 'string' ? workspace.path : null
          if (cwd !== null && cwd.length > 0) cwds.add(cwd)
        }
      } catch (error) { /* workspace registry is optional */ }
      for (const cwd of cwds) await mergeSkills({ cwd })
      try {
        const layers = ctx.systemPrompt && ctx.systemPrompt.layers
        if (isObject(layers)) {
          mergePromptLayer(layers.global, undefined)
          if (layers.scoped && typeof layers.scoped.entries === 'function') {
            for (const [scope, layer] of layers.scoped.entries()) mergePromptLayer(layer, scope)
          }
        }
      } catch (error) { /* prompt layers are optional */ }
      try {
        const layers = ctx.tools && ctx.tools.layers
        if (isObject(layers)) {
          mergeToolLayer(layers.global)
          if (layers.scoped && typeof layers.scoped.values === 'function') {
            for (const layer of layers.scoped.values()) mergeToolLayer(layer)
          }
        }
      } catch (error) { /* tool layers are optional */ }
      // Prior session captures are another source of skill entries for
      // workspaces that are not live right now.
      for (const capture of built.values()) {
        for (const row of capture.skills || []) {
          if (isObject(row) && typeof row.name === 'string' && !skillMap.has(row.name)) {
            skillMap.set(row.name, { ...row, channel: 'skills' })
          }
        }
      }

      const sections = [...sectionMap.values()]
      const contexts = [...contextMap.values()]
      const tools = [...toolMap.values()]
      const skills = [...skillMap.values()]
      // Messages are display-only and only exist in real session captures;
      // union the observed kinds so the global page is not missing them.
      const messages = []
      const messageNames = new Set()
      for (const capture of [...built.values(), ...staged.values()]) {
        for (const row of capture.messages || []) {
          if (!isObject(row) || typeof row.name !== 'string' || messageNames.has(row.name)) continue
          messageNames.add(row.name)
          messages.push({ ...row, channel: 'messages' })
        }
      }
      const sum = (rows) => rows.reduce((total, row) => total + (Number(row.chars) || 0), 0)
      const sectionChars = sum(sections)
      const contextChars = sum(contexts)
      const toolChars = sum(tools)
      const capture = {
        id: 'scan-' + Date.now().toString(36),
        at: Date.now(),
        scope: 'global',
        sessionId: null,
        profileId: null,
        provider: null,
        model: null,
        ptc: sectionMap.has('tools:sdk'),
        sections,
        contexts,
        tools,
        skills,
        messages,
        totals: { sections: sectionChars, contexts: contextChars, tools: toolChars, skills: sum(skills), messages: sum(messages), all: sectionChars + contextChars + toolChars },
        host: { system: null, tools: null, messages: null, window: null },
      }
      // A scan carries no session and no profile, so it must not replace a
      // session capture; it only feeds clients that have no session.
      globalCapture = capture
      bump()
      schedulePersist()
      return capture
    } finally {
      scanning = false
    }
  }

  return {
    /** Stage one assembled step. Cheap: no measurement, no stringify, no I/O. */
    stage(context, sessionId, profile, pristine, applied, denied, contextOriginals, toolDefinitions) {
      const agent = context.agent
      let admitted = null
      try {
        const toolSet = context.toolSet
        if (toolSet && typeof toolSet.view === 'function') {
          const view = toolSet.view(context.scope)
          // A disposed selection also views as empty; an empty admission set
          // carries no information, so leave it unknown rather than marking
          // every visible tool as not included.
          if (view && typeof view.keys === 'function' && (typeof view.size !== 'number' || view.size > 0)) admitted = new Set(view.keys())
        }
      } catch (error) { /* step selection is optional */ }
      staged.delete(sessionId)
      staged.set(sessionId, {
        sessionId,
        agent,
        session: agent && agent.session ? agent.session : null,
        scope: context.scope,
        toolSet: context.toolSet,
        admitted,
        profile,
        pristine,
        applied,
        denied: denied instanceof Set ? new Set(denied) : null,
        contextOriginals: contextOriginals instanceof Map ? new Map(contextOriginals) : null,
        toolDefinitions: Array.isArray(toolDefinitions) ? toolDefinitions : null,
        modelSelection: isObject(context.modelSelection) ? context.modelSelection : null,
        at: Date.now(),
        messages: messagesBySession.get(sessionId) || [],
        capture: null,
        building: null,
      })
      while (staged.size > MAX_STAGED) staged.delete(staged.keys().next().value)
      bump()
    },
    stageMessages(sessionId, rows) {
      messagesBySession.delete(sessionId)
      messagesBySession.set(sessionId, rows)
      while (messagesBySession.size > MAX_STAGED) messagesBySession.delete(messagesBySession.keys().next().value)
      const entry = staged.get(sessionId)
      if (entry) {
        entry.messages = rows
        entry.capture = null
      }
      bump()
      // A new injection kind should show up in the global entries page without
      // waiting for the panel's 30s TTL. Coalesce bursts into one scan.
      const known = new Set((globalCapture && Array.isArray(globalCapture.messages) ? globalCapture.messages : []).map((row) => row && row.name))
      if (inventoryTimer === null && rows.some((row) => row && !known.has(row.name))) {
        inventoryTimer = setTimeout(() => {
          inventoryTimer = null
          void rescan().catch((error) => console.warn('[context-presets] inventory refresh failed', error))
        }, 1200)
      }
    },
    materialize,
    /** The model a step last reported, without materializing a capture. */
    lastModel(sessionId) {
      const entry = staged.get(sessionId)
      if (entry && isObject(entry.modelSelection) && typeof entry.modelSelection.model === 'string') return entry.modelSelection.model
      const capture = built.get(sessionId)
      return capture && typeof capture.model === 'string' ? capture.model : null
    },
    rescan,
    revision,
    ensure: async () => {
      await load()
      if (globalCapture !== null && Date.now() - Number(globalCapture.at) < INVENTORY_TTL_MS) return null
      try { return await rescan() } catch (error) { return null }
    },
    scanning: () => scanning,
    isStale: (capture) => capture !== null && capture !== undefined && diskCaptures.has(capture),
    forSession: async (sessionId) => {
      // A session capture is the most precise answer, but a session that has
      // never been materialized must still show the complete inventory rather
      // than an empty entries page.
      const sessionCapture = typeof sessionId === 'string' && sessionId.length > 0 ? await materialize(sessionId) : null
      if (sessionCapture !== null) return sessionCapture
      if (globalCapture !== null) return globalCapture
      const newest = Array.from(built.values()).pop()
      return newest || null
    },
    /** Flush the pending debounced capture so a clean shutdown keeps the last step. */
    dispose: async () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      if (inventoryTimer !== null) {
        clearTimeout(inventoryTimer)
        inventoryTimer = null
      }
      await persistNow()
    },
  }
}

function publicCapture(capture, stale) {
  if (capture === null || capture === undefined) return null
  const row = (entry) => ({
    name: entry.name,
    channel: entry.channel,
    group: entry.group,
    origin: entry.origin,
    provider: entry.provider,
    chars: entry.chars,
    on: entry.on,
    present: entry.present,
    blocked: entry.blocked,
    risk: entry.risk,
    overridden: entry.overridden,
    sent: entry.sent,
    step: entry.step,
    preview: String(entry.text || '').slice(0, 280),
  })
  const rows = (list) => (Array.isArray(list) ? list.filter(isObject) : []).map(row)
  return {
    id: capture.id,
    at: capture.at,
    scope: capture.scope,
    sessionId: capture.sessionId,
    profileId: capture.profileId,
    provider: capture.provider,
    model: capture.model,
    ptc: capture.ptc,
    truncated: capture.truncated === true,
    stale: stale === true,
    sections: rows(capture.sections),
    contexts: rows(capture.contexts),
    tools: rows(capture.tools),
    skills: rows(capture.skills),
    messages: rows(capture.messages),
    totals: isObject(capture.totals) ? capture.totals : { ...EMPTY_TOTALS },
    host: isObject(capture.host) ? capture.host : { ...EMPTY_HOST },
  }
}

// ---------------------------------------------------------------- RPC helpers
async function readBody(req) {
  const chunks = []
  let received = 0
  for await (const chunk of req) {
    received += chunk.byteLength
    if (received > MAX_BODY_BYTES) {
      const error = new Error('rpc body too large')
      error.code = 'RPC_BODY_TOO_LARGE'
      throw error
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

const foldError = (error) => ({ ok: false, error: { code: 'context-presets/error', message: String(error && error.message ? error.message : error), details: {} } })

const revisionOf = (store, captureStore) => store.revision() + ':' + captureStore.revision()
const readView = (body) => (isObject(body) && body.view === 'chip' ? 'chip' : 'panel')

/** Known workspaces for the binding table's picker; paths match session cwds. */
function listWorkspaces(ctx) {
  const rows = []
  const seen = new Set()
  try {
    const registry = ctx && typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : null
    for (const workspace of registry && typeof registry.list === 'function' ? registry.list() : []) {
      if (!isObject(workspace)) continue
      const path = normalizeWorkspacePath(workspace.path)
      if (path.length === 0) continue
      const key = workspacePathKey(path)
      if (seen.has(key)) continue
      seen.add(key)
      rows.push({
        id: typeof workspace.id === 'string' && workspace.id.length > 0 ? workspace.id : path,
        path,
        title: typeof workspace.title === 'string' ? workspace.title.slice(0, 400) : '',
      })
      if (rows.length >= MAX_BINDINGS) break
    }
  } catch (error) { /* workspace registry is optional */ }
  return rows
}

function profileIdOf(incoming) {
  if (!isObject(incoming) || typeof incoming.id !== 'string') throw new Error('profile id is required')
  const id = incoming.id.trim()
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id)) throw new Error('profile id must be 1-64 letters, digits, - or _')
  return id
}

async function snapshot(store, captureStore, sessionId, ctx, clientSelection, view) {
  const state = store.state
  const session = typeof sessionId === 'string' && state.sessions[sessionId] ? state.sessions[sessionId] : null
  const pinned = isObject(session) && typeof session.profile === 'string' && isObject(state.profiles[session.profile])
  const sessionCapture = view === 'chip' ? null : await captureStore.forSession(sessionId)
  const liveSelection = clientSelection || (typeof sessionId === 'string' ? selectionForSession(ctx, sessionId) : null)
  const captureSelection = sessionCapture && sessionCapture.sessionId === sessionId && typeof sessionCapture.model === 'string' ? { model: sessionCapture.model } : null
  const selection = liveSelection || captureSelection
  const workspacePath = typeof sessionId === 'string' && sessionId.length > 0 ? await store.workspacePathFor(sessionId) : null
  const workspaceBinding = workspacePath === null ? null : store.workspaceBindingFor(workspacePath)
  const base = {
    ok: true,
    rev: revisionOf(store, captureStore),
    defaultProfile: state.defaultProfile,
    session: typeof sessionId === 'string' ? sessionId : null,
    sessionProfile: pinned ? session.profile : 'auto',
    sessionMode: session ? (session.mode || 'auto') : 'auto',
    sessionPinned: pinned,
    resolved: pinned ? session.profile : store.resolveFor(selection, workspacePath),
    currentModel: selection && typeof selection.model === 'string' ? selection.model : null,
    workspace: workspacePath,
    workspaceBinding,
  }
  if (view === 'chip') {
    return {
      ...base,
      profiles: Object.values(state.profiles).map((profile) => ({ id: profile.id, label: profile.label })),
      capture: null,
    }
  }
  return {
    ...base,
    profiles: Object.values(state.profiles),
    bindings: state.bindings,
    workspaceBindings: state.workspaceBindings,
    workspaces: listWorkspaces(ctx),
    stale: captureStore.isStale(sessionCapture),
    scanning: captureStore.scanning(),
    capture: publicCapture(sessionCapture, captureStore.isStale(sessionCapture)),
  }
}

function findRow(capture, channel, name) {
  if (capture === null || capture === undefined) return null
  const list = Array.isArray(capture[channel]) ? capture[channel] : null
  if (list === null) return null
  return list.find((row) => row.name === name) || null
}

async function syncAutoSelection(store, captureStore, ctx, sessionId, clientSelection) {
  const session = store.state.sessions[sessionId]
  if (!isObject(session) || typeof session.profile !== 'string' || session.mode === 'manual') return
  const live = clientSelection || selectionForSession(ctx, sessionId)
  if (!live || typeof live.model !== 'string' || live.model.length === 0) return
  const stagedModel = typeof session.model === 'string' && session.model.length > 0 ? session.model : captureStore.lastModel(sessionId)
  const previous = typeof stagedModel === 'string' && stagedModel.length > 0 ? stagedModel : null
  if (previous !== null && previous !== live.model) {
    await store.repin(sessionId, live)
    return
  }
  if (previous === null) {
    await store.mutate((state) => {
      const current = state.sessions[sessionId]
      if (!isObject(current)) return
      current.model = live.model
      if (typeof live.provider === 'string') current.provider = live.provider
    })
  }
}

function handleRpc(store, captureStore, ctx) {
  return async (method, payload) => {
    await store.ready()
    // Cheap stat: another DSH instance may have written state.json, and even a
    // pure read should not serve an indefinitely stale copy.
    await store.refresh()
    const body = isObject(payload) ? payload : {}
    const view = readView(body)
    const sessionId = typeof body.session === 'string' ? body.session : undefined
    switch (method) {
      case 'state': {
        // A read: it previews a client-supplied selection but never pins or
        // persists. Use 'sync-selection' when the model selection must land.
        if (view !== 'chip') await captureStore.ensure()
        if (!rpcSelection(body) && typeof body.knownRev === 'string' && body.knownRev === revisionOf(store, captureStore)) {
          return { ok: true, rev: body.knownRev, unchanged: true }
        }
        return snapshot(store, captureStore, sessionId, ctx, rpcSelection(body), view)
      }
      case 'sync-selection': {
        if (typeof sessionId !== 'string' || sessionId.length === 0) throw new Error('session is required')
        const clientSelection = rpcSelection(body)
        await syncAutoSelection(store, captureStore, ctx, sessionId, clientSelection)
        if (view !== 'chip') await captureStore.ensure()
        return snapshot(store, captureStore, sessionId, ctx, clientSelection, view)
      }
      case 'rescan': {
        await captureStore.rescan()
        return snapshot(store, captureStore, sessionId, ctx, null, view)
      }
      case 'entry-text': {
        const capture = await captureStore.forSession(sessionId)
        const channel = typeof body.channel === 'string' ? body.channel : ''
        const name = typeof body.name === 'string' ? body.name : ''
        const row = findRow(capture, channel, name)
        if (row === null) return null
        return { name: row.name, channel, text: row.text, source: row.source, chars: row.chars }
      }
      case 'apply': {
        // One write for every staged profile plus the binding table. The panel
        // used to send one save-profile per edited profile, each one a full
        // lock/read/persist cycle and a full snapshot response.
        const incoming = Array.isArray(body.profiles) ? body.profiles : []
        const bindings = Array.isArray(body.bindings) ? body.bindings : null
        const workspaceBindings = Array.isArray(body.workspaceBindings) ? body.workspaceBindings : null
        // Validate and normalize every profile before touching live state: a
        // throw midway would otherwise leave unpersisted edits in memory.
        const normalized = incoming.map((raw) => {
          const id = profileIdOf(raw)
          return normalizeProfile({ ...raw, id }, id)
        })
        await store.mutate((state) => {
          const ids = new Set(Object.keys(state.profiles))
          for (const profile of normalized) ids.add(profile.id)
          if (ids.size > MAX_PROFILES) throw new Error('too many profiles')
          for (const profile of normalized) state.profiles[profile.id] = profile
          if (bindings !== null) state.bindings = normalizeBindings(bindings, state.profiles)
          if (workspaceBindings !== null) state.workspaceBindings = normalizeWorkspaceBindings(workspaceBindings, state.profiles)
          trimSessions(state)
        })
        return snapshot(store, captureStore, sessionId, ctx, null, view)
      }
      case 'save-profile': {
        const incoming = body.profile
        const id = profileIdOf(incoming)
        await store.mutate((state) => {
          if (!state.profiles[id] && Object.keys(state.profiles).length >= MAX_PROFILES) throw new Error('too many profiles')
          state.profiles[id] = normalizeProfile({ ...incoming, id }, id)
        })
        return snapshot(store, captureStore, sessionId, ctx, null, view)
      }
      case 'delete-profile': {
        const id = typeof body.id === 'string' ? body.id : ''
        await store.mutate((state) => {
          if (!state.profiles[id]) throw new Error('profile not found')
          if (Object.keys(state.profiles).length <= 1) throw new Error('at least one profile must remain')
          delete state.profiles[id]
          if (state.defaultProfile === id) state.defaultProfile = Object.keys(state.profiles)[0]
          for (const binding of state.bindings) if (binding.profile === id) binding.profile = state.defaultProfile
          for (const binding of state.workspaceBindings) if (binding.profile === id) binding.profile = state.defaultProfile
          for (const [id2, value] of Object.entries(state.sessions)) {
            if (value.profile === id) delete state.sessions[id2]
          }
        })
        return snapshot(store, captureStore, sessionId, ctx, null, view)
      }
      case 'set-default': {
        const id = typeof body.id === 'string' ? body.id : ''
        await store.mutate((state) => {
          if (!state.profiles[id]) throw new Error('profile not found')
          state.defaultProfile = id
        })
        return snapshot(store, captureStore, sessionId, ctx, null, view)
      }
      case 'set-session': {
        const profile = typeof body.profile === 'string' ? body.profile : 'auto'
        if (typeof sessionId !== 'string' || sessionId.length === 0) throw new Error('session id is required')
        if (profile !== 'auto' && !store.state.profiles[profile]) throw new Error('profile not found')
        const lastModel = captureStore.lastModel(sessionId)
        const clientSelection = rpcSelection(body)
        const liveSelection = selectionForSession(ctx, sessionId)
        const captureSelection = typeof lastModel === 'string' && lastModel.length > 0 ? { model: lastModel } : null
        const selection = clientSelection || liveSelection || captureSelection
        const existing = store.state.sessions[sessionId]
        if (profile === 'auto' && (!isObject(existing) || typeof existing.profile !== 'string')) {
          if (isObject(existing)) await store.mutate((state) => { delete state.sessions[sessionId] })
          return snapshot(store, captureStore, sessionId, ctx, clientSelection, view)
        }
        const autoId = profile === 'auto' ? await store.resolveAuto(sessionId, selection) : null
        await store.mutate((state) => {
          const id = profile === 'auto' ? autoId : profile
          const chosen = state.profiles[id] || state.profiles[state.defaultProfile]
          state.sessions[sessionId] = {
            profile: chosen.id,
            mode: profile === 'auto' ? 'auto' : 'manual',
            provider: selection && typeof selection.provider === 'string' ? selection.provider : null,
            model: selection && typeof selection.model === 'string' ? selection.model : null,
            at: Date.now(),
          }
          trimSessions(state)
        })
        return snapshot(store, captureStore, sessionId, ctx, clientSelection, view)
      }
      default:
        throw new Error('unknown method: ' + method)
    }
  }
}

// ---------------------------------------------------------------- apply
export function apply(ctx) {
  const store = new Store(ctx)
  const captureStore = createCaptureStore(ctx)
  const live = new Map()

  void store.ready().catch((error) => console.warn('[context-presets] init failed', error))
  ctx.effect(() => {
    const timer = setTimeout(() => { void captureStore.rescan().catch((error) => console.warn('[context-presets] catalog init failed', error)) }, 1500)
    return () => {
      clearTimeout(timer)
      void captureStore.dispose().catch((error) => console.warn('[context-presets] catalog flush failed', error))
    }
  })

  const isPinned = (sessionId) => {
    const session = store.state ? store.state.sessions[sessionId] : null
    return isObject(session) && typeof session.profile === 'string' && isObject(store.state.profiles[session.profile])
  }

  // The waterfall runs for every assembly; only real agent steps are captured
  // and transformed. Diagnostics (no agent) are left untouched.
  ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const resolved = await next()
    try {
      if (!isObject(context) || !context.agent || !context.agent.session) return resolved
      // A subagent is composed by the delegation service with its own tools and
      // prompt; applying the parent's preset (and writing a session pin) here
      // would override that composition and fill the session cap with children.
      const header = context.agent.session.header
      if (isObject(header) && header.origin === 'subagent') return resolved
      await store.ready()
      const sessionId = String(context.agent.session.id || 'unknown')
      const entry = live.get(sessionId)
      // Scan the event log only until the session is known to be pinned. After
      // the first human message this check is O(1) instead of O(history).
      if (entry === undefined || entry.pinned !== true) {
        if (hasHumanHistory(context.agent.session)) {
          await store.pin(sessionId, context.modelSelection)
          if (entry) entry.pinned = true
        } else if (entry && isPinned(sessionId)) {
          entry.pinned = true
        }
      }
      const profile = await store.profileForStep(sessionId, context.modelSelection)
      const applied = applyProfile(resolved, profile)
      captureStore.stage(context, sessionId, profile, resolved, applied, entry ? entry.denied : null, entry ? entry.contextOriginals : null, entry ? entry.toolDefinitions : null)
      return applied
    } catch (error) {
      console.warn('[context-presets] apply failed', error)
      return resolved
    }
  })

  const releaseEntry = (entry) => {
    for (const dispose of entry.disposers.splice(0)) {
      try {
        if (typeof dispose === 'function') dispose()
      } catch (error) { /* already gone */ }
    }
  }

  const releaseContext = async (entry) => {
    const fiber = entry.contextFiber
    entry.contextFiber = null
    if (fiber === null) return
    try { await fiber.dispose() } catch (error) { /* already gone */ }
  }

  const applyScopedBody = async (agent, entry, profile) => {
    try {
      entry.sessionId = String(agent.session && agent.session.id ? agent.session.id : '')
      if (!isObject(profile)) return
      // Tools/skills and runtime contexts change independently: a re-pin after a
      // context-only edit must rebuild the shadow providers without touching the
      // tool/skill fibers, and a tools-only edit must not re-register shadows
      // (each rebuild changes the assembled prompt and breaks the prompt cache).
      const toolSignature = JSON.stringify({ id: profile.id, tools: profile.tools, skills: profile.skills })
      const contextSignature = JSON.stringify({ id: profile.id, contexts: profile.contexts })
      const refreshTools = entry.signature !== toolSignature
      const refreshContext = entry.contextSignature !== contextSignature
      if (!refreshTools && !refreshContext) return

      let skillDiscoveryFailed = false
      if (refreshTools) {
        releaseEntry(entry)
        entry.signature = toolSignature
        entry.denied = new Set()
        entry.toolDefinitions = null

        let skillNames = []
        if (profile.skills && profile.skills.mode === 'except') {
          try {
            const service = ctx.get('skills')
            const header = agent.session && agent.session.header ? agent.session.header : null
            const options = { scope: agent }
            if (header && typeof header.cwd === 'string' && header.cwd.length > 0) options.cwd = header.cwd
            if (service && typeof service.list === 'function') {
              const skillList = await service.list(options)
              skillNames = skillList.map((skill) => String(skill.name || '')).filter((name) => name.length > 0)
            }
          } catch (error) {
            skillDiscoveryFailed = true
            console.warn('[context-presets] skill discovery failed', error)
          }
        }
        const denySkills = selectDeny(profile.skills, skillNames)

        try {
          const toolFiber = agent.ctx.inject(['tools'], (scoped) => {
            try {
              const definitions = scoped.tools.definitions(agent)
              const names = definitions.map((definition) => definition.name)
              // Snapshot the model-facing subset while the scope is alive: a
              // capture materialized after the step may no longer see these
              // preset-scoped tools through the live registry.
              entry.toolDefinitions = definitions.map((definition) => ({
                name: String(definition.name || ''),
                description: String(definition.description || ''),
                parameters: definition.parameters,
              }))
              const deny = selectDeny(profile.tools, names)
              const attempt = (list) => {
                if (list.length === 0) return
                try {
                  scoped.tools.restrict({ deny: list })
                  for (const name of list) entry.denied.add(name)
                } catch (error) {
                  const message = String(error && error.message ? error.message : error)
                  const unknown = Array.from(message.matchAll(/"([^"]+)"/g)).map((match) => match[1]).filter((name) => list.indexOf(name) >= 0)
                  const next = list.filter((name) => unknown.indexOf(name) < 0)
                  if (unknown.length > 0 && next.length > 0) attempt(next)
                  else console.warn('[context-presets] tool restriction skipped:', message.slice(0, 240))
                }
              }
              attempt(deny)
            } catch (error) {
              console.warn('[context-presets] tool restriction failed', error)
            }
          })
          // The injection fiber owns every restrict() effect: disposing it lifts them.
          entry.disposers.push(() => { void toolFiber.dispose() })
          await toolFiber
        } catch (error) {
          console.warn('[context-presets] tool restriction injection failed', error)
        }

        if (denySkills.length > 0) {
          try {
            const skillFiber = agent.ctx.inject(['skills'], (scoped) => {
              try {
                for (const name of denySkills) {
                  scoped.skills.register({
                    name,
                    description: 'Hidden by context presets',
                    content: '',
                    provider: 'dsh-context-presets',
                    invocation: { modelInvocable: false, userInvocable: false },
                  })
                }
              } catch (error) {
                console.warn('[context-presets] skill restriction failed', error)
              }
            })
            // The injection fiber owns the shadow registrations: disposing it lifts them.
            entry.disposers.push(() => { void skillFiber.dispose() })
            // skills is optional: wait only when it is already present; otherwise the
            // fiber registers the shadows whenever the service appears.
            if (ctx.get('skills') !== undefined) await skillFiber
          } catch (error) {
            console.warn('[context-presets] skill restriction injection failed', error)
          }
        }
        if (skillDiscoveryFailed) entry.signature = null
      }

      if (refreshContext) {
        entry.contextSignature = contextSignature
        entry.contextOriginals = new Map()
        await releaseContext(entry)
        const contextChannel = profile.contexts
        const wantsContextShadow = isObject(contextChannel) && (contextChannel.mode !== 'all' || Object.keys(contextChannel.replace || {}).length > 0)
        if (wantsContextShadow) {
          try {
            const contextFiber = agent.ctx.inject(['systemPrompt'], (scoped) => {
              try {
                const layers = scoped.systemPrompt ? scoped.systemPrompt.layers : null
                if (!layers || typeof layers.merge !== 'function') return
                // A scoped registration shadows the original provider, so refreshContext keeps the
                // effective text (empty renders nothing) instead of restoring the host text.
                const providers = layers.merge(agent, (layer) => layer.contexts)
                for (const [name, provider] of providers) {
                  if (typeof name !== 'string' || !isObject(provider)) continue
                  const replacement = isObject(contextChannel.replace) ? contextChannel.replace[name] : undefined
                  const allowed = channelAllows(contextChannel, name)
                  if (allowed && typeof replacement !== 'string') continue
                  const shadow = {
                    name,
                    order: Number.isFinite(provider.order) ? provider.order : 0,
                    text: allowed ? replacement : '',
                    required: provider.required === true,
                  }
                  if (provider.interpolate !== undefined) shadow.interpolate = provider.interpolate
                  try {
                    const original = typeof provider.text === 'string' ? provider.text : typeof provider.text === 'function' ? String(provider.text({ agent, scope: agent }) || '') : ''
                    if (original.length > 0) entry.contextOriginals.set(name, clampText(original))
                  } catch (error) { /* dynamic provider unavailable */ }
                  try {
                    scoped.systemPrompt.context(shadow)
                  } catch (error) {
                    // The provider may already live in this exact layer; leave it untouched.
                  }
                }
              } catch (error) {
                console.warn('[context-presets] context shadow failed', error)
              }
            })
            entry.contextFiber = contextFiber
            await contextFiber
          } catch (error) {
            console.warn('[context-presets] context shadow injection failed', error)
          }
        }
      }
    } catch (error) {
      console.warn('[context-presets] scoped apply failed', error)
    }
  }

  // One apply at a time per agent: a later profile must not dispose a fiber a
  // previous apply is still registering through.
  const applyScoped = (agent, entry, profile) => {
    const task = entry.chain.then(() => applyScopedBody(agent, entry, profile), () => applyScopedBody(agent, entry, profile))
    entry.chain = task.then(() => undefined, () => undefined)
    return task
  }

  const attachAgent = async (agent) => {
    try {
      if (!agent || !agent.ctx || !agent.session) return
      const sessionId = String(agent.session.id || '')
      if (sessionId.length === 0) return
      if (live.has(sessionId)) return
      // See the waterfall: subagents keep the composition the delegation service
      // built and never take a session slot in state.json.
      const header = agent.session.header
      if (isObject(header) && header.origin === 'subagent') return
      const entry = { agent, sessionId, disposers: [], signature: null, contextSignature: null, denied: new Set(), toolDefinitions: null, contextFiber: null, contextOriginals: null, chain: Promise.resolve(), pinned: false }
      live.set(sessionId, entry)
      const initialSelection = readSelection(agent)
      await store.ready()
      if (isPinned(sessionId)) entry.pinned = true
      else if (hasHumanHistory(agent.session)) {
        await store.pin(sessionId, initialSelection)
        entry.pinned = true
      }
      const initialProfile = await store.profileForStep(sessionId, initialSelection)
      const off = agent.ctx.on('agent/pre-step', async (step, next) => {
        const decision = await next()
        try {
          await store.ready()
          const selection = isObject(step) && isObject(step.modelSelection) ? step.modelSelection : readSelection(agent)
          const human = hasHumanMessages(isObject(step) ? step.messages : null) || (entry.pinned !== true && hasHumanHistory(agent.session))
          const entered = isObject(decision) && decision.kind !== 'reject' && Array.isArray(decision.messages) && decision.messages.length > 0
          if (human && entered) {
            await store.pin(sessionId, selection)
            entry.pinned = true
          }
          const profile = await store.profileForStep(sessionId, selection)
          await applyScoped(agent, entry, profile)
          const rows = messageRows(decision, step && step.step)
          if (rows.length > 0) captureStore.stageMessages(sessionId, rows)
        } catch (error) {
          console.warn('[context-presets] pre-step apply failed', error)
        }
        return decision
      })
      agent.ctx.effect(() => () => {
        try { off() } catch (error) { /* already gone */ }
        releaseEntry(entry)
        void releaseContext(entry)
        if (live.get(sessionId) === entry) live.delete(sessionId)
      })
      await applyScoped(agent, entry, initialProfile)
    } catch (error) {
      console.warn('[context-presets] agent hook failed', error)
    }
  }

  ctx.on('agent/created', async (payload) => { await attachAgent(payload && payload.agent) })
  // A plugin reload (HMR or the Plugins page) does not replay agent/created for
  // agents that were already live. Attach them explicitly so a profile edit
  // follows the preset name without waiting for a DSH restart.
  void (async () => {
    try {
      for (const agent of ctx.get('agents')?.list?.() || []) await attachAgent(agent)
    } catch (error) {
      console.warn('[context-presets] existing agent attach failed', error)
    }
  })()

  // Before the first send a model switch previews a binding. After that an
  // explicit switch re-resolves auto sessions; manual sessions stay fixed.
  ctx.on('session/event', (session, event) => {
    try {
      if (!isObject(event) || event.type !== 'model/selection') return
      const sessionId = String(session && session.id ? session.id : '')
      if (sessionId.length === 0) return
      const entry = live.get(sessionId)
      if (!entry) return
      void (async () => {
        await store.ready()
        const existing = store.state.sessions[sessionId]
        if (isObject(existing) && existing.mode === 'manual' && typeof existing.profile === 'string') return
        const liveSelection = readSelection(entry.agent)
        const selection = isObject(event.data) ? event.data : liveSelection
        // Two rapid switches can deliver their events out of order; only the
        // selection the agent currently reports may rewrite the pin.
        if (isObject(liveSelection) && typeof liveSelection.model === 'string' && isObject(selection)
          && typeof selection.model === 'string' && liveSelection.model !== selection.model) return
        const profile = await store.repin(sessionId, selection)
        await applyScoped(entry.agent, entry, profile)
      })().catch((error) => console.warn('[context-presets] model switch apply failed', error))
    } catch (error) { /* live preview is optional */ }
  })

  // RPC: the panel and the composer chip both talk to this one handler.
  const handle = handleRpc(store, captureStore, ctx)
  ctx.inject(['connection', 'webServer'], (scope) => {
    const connection = scope.connection
    const webServer = scope.webServer
    if (!connection || typeof connection.admit !== 'function' || !webServer || typeof webServer.register !== 'function') {
      console.warn('[context-presets] connection/webServer unavailable; panel disabled')
      return
    }
    const handler = async (req, res) => {
      let rejection
      try {
        rejection = typeof connection.requestRejection === 'function' ? connection.requestRejection(req) : undefined
      } catch (error) {
        res.writeHead(500)
        res.end('admission failed')
        return
      }
      if (typeof rejection === 'number') {
        res.writeHead(rejection)
        res.end(rejection === 401 ? 'unauthorized' : 'forbidden')
        return
      }
      let admission
      try {
        admission = connection.admit(req)
      } catch (error) {
        res.writeHead(500)
        res.end('admission failed')
        return
      }
      if (admission && 'rejection' in admission) {
        res.writeHead(admission.rejection)
        res.end(admission.rejection === 401 ? 'unauthorized' : 'forbidden')
        return
      }
      if (!admission || !admission.peer || !admission.peer.principal || admission.peer.principal.kind !== 'owner') {
        res.writeHead(403)
        res.end('forbidden')
        return
      }
      const pathname = new URL(req.url || '/', 'http://dsh.internal').pathname
      const endpoint = pathname.startsWith(RPC_PATH + '/') ? pathname.slice(RPC_PATH.length + 1) : ''
      if (req.method !== 'POST' || !/^[a-z][a-z0-9-]{0,63}$/i.test(endpoint)) {
        res.writeHead(404)
        res.end('not found')
        return
      }
      if ((req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
        res.writeHead(415)
        res.end('content type must be application/json')
        return
      }
      let body
      try {
        body = JSON.parse(await readBody(req))
      } catch (error) {
        if (error && error.code === 'RPC_BODY_TOO_LARGE') {
          res.writeHead(413, { connection: 'close' })
          res.end()
          req.destroy()
          return
        }
        res.writeHead(400)
        res.end('body is not JSON')
        return
      }
      const rpcId = body && typeof body.rpcId === 'string' ? body.rpcId : 'invalid-request'
      const respond = (result) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify({ type: 'server-response', rpcId, result }))
      }
      if (!body || body.type !== 'client-request' || typeof body.rpcId !== 'string' || typeof body.method !== 'string') {
        respond({ ok: false, error: { code: 'gateway/bad-request', message: 'invalid client-request message', details: {} } })
        return
      }
      if (body.method !== endpoint) {
        respond({ ok: false, error: { code: 'gateway/bad-request', message: 'method does not match endpoint', details: {} } })
        return
      }
      try {
        respond({ ok: true, value: await handle(endpoint, body.payload) })
      } catch (error) {
        respond(foldError(error))
      }
    }
    scope.effect(() => webServer.register({ kind: 'prefix', path: RPC_PATH, handler }), 'context-presets rpc')
  })
}

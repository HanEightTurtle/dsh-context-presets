// dsh-context-presets - host half.
//
// A profile is one complete recipe for a request: which sections, runtime
// contexts and tool schemas are kept, which are removed, which texts are
// replaced, plus an optional persona prefix/suffix. On every model step the
// profile is resolved for the session (manual override -> the first matching
// row of the merged workspace/model binding table -> default) and applied in the
// system-prompt waterfall.
//
// Captures are diagnostic only. The waterfall stages the assembly it just
// produced (one object, no measurement) and materializes a catalog row set only
// when a client asks for the panel. A step nobody looks at therefore costs no
// schema stringify, no per-character scan and no disk write.
import { mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve as resolvePath } from 'node:path'

export const name = 'context-presets'
// The host half does not depend on the web transport: the panel RPC attaches
// through ctx.inject(['connection', 'webServer']) when both services exist.
export const inject = ['tools', 'systemPrompt']
export const version = '0.8.0'

const RPC_PATH = '/context-presets-rpc'
// state.json and catalog.json are the only documents that outlive the process,
// so they are the only two that carry a format version.
const STATE_VERSION = 6
const CATALOG_VERSION = 1
// How long the catalog write is debounced after a capture is materialized.
// Only a materialized (opened panel) capture is ever written, so this bounds
// disk traffic to roughly one write per visible polling window.
const persistDebounceMs = () => {
  const configured = Number(process.env.DSH_CONTEXT_PRESETS_PERSIST_MS)
  return Number.isFinite(configured) && configured >= 0 ? configured : 5000
}
const SKILLS_TTL_MS = 30000
// Global inventory staleness: the panel may be opened long after startup, and
// live agents/tools/skills change. Refresh on demand instead of trusting a
// catalog written by an older process forever.
const INVENTORY_TTL_MS = 30000
const RISK_CONTEXTS = new Set(['working-directory:current', 'sandbox:policy', 'approval:policy'])
const PROFILE_CHANNELS = ['sections', 'contexts', 'skills', 'tools', 'messages']
// Marks definitions this plugin registers as scoped shadows, so inventory
// scans can skip session-specific overrides and keep the host entries.
const SHADOW_MARK = '__contextPresetsShadow'
// Carries the pre-shadow source text of a complete section to the capture.
const SHADOW_SOURCE = Symbol('contextPresetsShadowSource')

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const hasOwn = (object, key) => object !== null
  && (typeof object === 'object' || typeof object === 'function')
  && Object.prototype.hasOwnProperty.call(object, key)
// Profile and session maps use null-prototype objects, so every id can be a
// plain key; lookups only ever consult own properties.
const safeMap = () => Object.create(null)
const ownProfile = (profiles, id) => typeof id === 'string'
  && hasOwn(profiles, id) && isObject(profiles[id])
  ? profiles[id]
  : null
const ownSession = (sessions, id) => typeof id === 'string'
  && hasOwn(sessions, id) && isObject(sessions[id])
  ? sessions[id]
  : null
const cloneState = (state) => {
  const copy = JSON.parse(JSON.stringify(state))
  copy.profiles = Object.assign(safeMap(), copy.profiles)
  copy.sessions = Object.assign(safeMap(), copy.sessions)
  return copy
}
function sessionIdOf(value, label = 'session id') {
  if (typeof value !== 'string' || value.length === 0) throw new Error(label + ' is required')
  return value
}
const isUsableSessionId = (value) => typeof value === 'string'
  && value.length > 0

// Runtime warnings are the breadcrumb for a scenario that falls outside the
// documented flows. Keep them to identifiers plus truncated error details:
// never conversation text, captures, credentials or profile settings.
const LOG_VALUE_MAX = 120
const LOG_ERROR_MAX = 320
const LOG_LINE_MAX = 700

function logValue(value, limit = LOG_VALUE_MAX) {
  if (value === null || value === undefined) return ''
  const text = String(value).replace(/\s+/g, ' ').trim()
  return text.length > limit ? text.slice(0, limit) + '…' : text
}

function logErrorDetails(error) {
  if (error === null || error === undefined) return ''
  if (typeof error !== 'object') return logValue(error, LOG_ERROR_MAX)
  const parts = []
  if (typeof error.code === 'string' && error.code.length > 0) parts.push('code=' + logValue(error.code, 80))
  if (typeof error.message === 'string' && error.message.length > 0) parts.push('message=' + logValue(error.message, LOG_ERROR_MAX))
  if (typeof error.path === 'string' && error.path.length > 0) parts.push('path=' + logValue(error.path, 160))
  if (typeof error.stack === 'string' && error.stack.length > 0) {
    const frames = error.stack.split('\n').slice(1, 3).map((line) => line.trim()).filter((line) => line.length > 0).join(' | ')
    if (frames.length > 0) parts.push('stack=' + logValue(frames, LOG_ERROR_MAX))
  }
  if (parts.length === 0) parts.push('message=' + logValue(String(error), LOG_ERROR_MAX))
  return parts.join(' ')
}

function logErrorSummary(error) {
  if (error === null || error === undefined) return ''
  if (typeof error !== 'object') return 'type=' + typeof error
  const parts = []
  if (typeof error.code === 'string' && error.code.length > 0) parts.push('code=' + logValue(error.code, 80))
  if (typeof error.name === 'string' && error.name.length > 0) parts.push('name=' + logValue(error.name, 80))
  if (typeof error.message === 'string') parts.push('messageLength=' + error.message.length)
  if (parts.length === 0) parts.push('type=object')
  return parts.join(' ')
}

function logFailure(scene, context, error, options) {
  const fields = []
  if (isObject(context)) {
    for (const [key, value] of Object.entries(context)) {
      if (value === null || value === undefined || value === '') continue
      const rendered = logValue(value)
      if (rendered.length > 0) fields.push(key + '=' + rendered)
    }
  }
  let line = '[context-presets] ' + logValue(scene, 160)
  if (fields.length > 0) line += ' (' + fields.join(' ') + ')'
  if (error !== undefined) {
    // Host service errors may quote provider names or prompt text; callers that
    // forward an error from the host pass { redact: true } so only its stable
    // code/type and length reach the log, never the raw message or stack.
    const detail = options && options.redact === true ? logErrorSummary(error) : logErrorDetails(error)
    if (detail.length > 0) line += ': ' + detail
  }
  if (line.length > LOG_LINE_MAX) line = line.slice(0, LOG_LINE_MAX) + '…'
  console.warn(line)
}

function sessionLogContext(sessionId, profile, selection, presetId) {
  const context = {}
  if (typeof sessionId === 'string' && sessionId.length > 0) context.session = sessionId
  if (isObject(profile) && typeof profile.id === 'string' && profile.id.length > 0) context.profile = profile.id
  if (typeof presetId === 'string' && presetId.length > 0) context.preset = presetId
  if (isObject(selection)) {
    if (typeof selection.model === 'string' && selection.model.length > 0) context.model = selection.model
    if (typeof selection.provider === 'string' && selection.provider.length > 0) context.provider = selection.provider
  }
  return context
}

/** Read an optional service through ctx.get() so Cordis inject rules are respected. */
function optionalService(ctx, name) {
  if (!isObject(ctx) || typeof name !== 'string' || name.length === 0) return null
  try {
    if (typeof ctx.get === 'function') {
      const value = ctx.get(name)
      if (value !== undefined && value !== null) return value
    }
  } catch (error) { /* optional services are best effort */ }
  try {
    const value = ctx[name]
    return value === undefined ? null : value
  } catch (error) { /* undeclared Cordis services throw on direct access */ }
  return null
}

// ------------------------------------------------------------- DSH 0.3 APIs
// DSH 0.3 (>=0.3.0-rc.3) exposes tool definitions through getAll() and
// registered layers, grouped prompt sections, and ToolStep declarations.
function modelToolSchema(definition) {
  if (!isObject(definition)) return null
  const name = typeof definition.name === 'string' ? definition.name : ''
  if (name.length === 0) return null
  const schema = {
    name,
    description: typeof definition.description === 'string' ? definition.description : '',
    parameters: definition.parameters,
  }
  if (definition.deferLoading === true) schema.deferLoading = true
  return schema
}

/** Tool definitions offered by the registries a layer includes. */
function includedToolDefinitions(layer, scope) {
  const out = []
  if (!isObject(layer) || !isObject(layer.includes) || typeof layer.includes.values !== 'function') return out
  try {
    for (const source of layer.includes.values()) {
      if (!isObject(source) || typeof source.getAll !== 'function') continue
      let definitions = []
      try {
        definitions = scope === undefined ? source.getAll() : source.getAll(scope)
      } catch (error) {
        if (scope !== undefined) { try { definitions = source.getAll() } catch (ignored) { definitions = [] } }
      }
      for (const definition of definitions || []) if (isObject(definition)) out.push(definition)
    }
  } catch (error) { /* included registries are optional */ }
  return out
}

/**
 * Model-facing tool schemas visible to a scope. getAll() returns the selected
 * root's entries (a PTC root exposes only run_code); registered layers fill in
 * the per-scope inventory so dormant, preset and PTC-bound tools remain
 * visible to the catalog.
 */
function listToolSchemas(tools, scope) {
  if (!isObject(tools)) return []
  const result = new Map()
  const add = (definition) => {
    const schema = modelToolSchema(definition)
    if (schema !== null && !result.has(schema.name)) result.set(schema.name, schema)
  }
  if (typeof tools.getAll === 'function') {
    try {
      const list = scope === undefined ? tools.getAll() : tools.getAll(scope)
      for (const definition of list || []) add(definition)
    } catch (error) { /* root registry may be unavailable */ }
    // A native root lists every visible tool; a PTC root lists only run_code.
    // Only supplement from registered layers when the root list is absent or
    // restricted to the PTC program entry (or not yet filled).
    if (result.size > 0 && [...result.keys()].some((name) => name !== 'run_code')) return [...result.values()]
  }
  const layers = tools.layers
  if (isObject(layers)) {
    if (typeof layers.merge === 'function') {
      try {
        const merged = layers.merge(scope, (layer) => layer.tools)
        if (merged && typeof merged.entries === 'function') {
          for (const [name, value] of merged.entries()) {
            const definition = isObject(value) ? value : null
            if (!isObject(definition)) continue
            add({ ...definition, name: typeof definition.name === 'string' && definition.name.length > 0 ? definition.name : name })
          }
        }
      } catch (error) { /* layer listing is optional */ }
    }
    // Included registries (AgentToolRegistry and similar) are not part of
    // layer.tools. The unscoped read lists their registered tools for the
    // inventory; a scoped read keeps only the tools added for that agent.
    for (const definition of includedToolDefinitions(layers.global, scope)) add(definition)
    try {
      if (typeof layers.chainLayers === 'function') {
        for (const layer of layers.chainLayers(scope) || []) for (const definition of includedToolDefinitions(layer, scope)) add(definition)
      } else if (scope !== undefined && isObject(layers.scoped) && typeof layers.scoped.get === 'function') {
        for (const definition of includedToolDefinitions(layers.scoped.get(scope), scope)) add(definition)
      }
    } catch (error) { /* layer chain is optional */ }
  }
  return [...result.values()]
}

/**
 * Resolve a service through an agent's scoped context so methods called on it
 * carry that scope (for example tools.restrict() and systemPrompt.section()).
 * Returns null when the host exposes only the injected fiber form, which the
 * plugin still supports as an asynchronous fallback.
 */
function directService(agent, name) {
  try {
    const scope = agent && agent.ctx
    if (!isObject(scope) || typeof scope.get !== 'function') return null
    const service = scope.get(name)
    return service === undefined || service === null ? null : service
  } catch (error) { /* optional service is unavailable */ }
  return null
}

/** Names one scoped tool layer can offer before restrictions. */
function layerToolNames(layer, scope) {
  const names = new Map()
  if (!isObject(layer)) return names
  try {
    if (typeof layer.candidates === 'function') {
      const candidates = layer.candidates(scope)
      if (candidates && typeof candidates.entries === 'function') {
        for (const [name] of candidates) names.set(String(name), true)
        return names
      }
    }
  } catch (error) { /* fall back to the layer tables */ }
  try {
    const tools = layer.tools
    if (isObject(tools)) {
      if (typeof tools.entries === 'function') {
        for (const [name, definition] of tools.entries()) {
          names.set(String(isObject(definition) && definition.name ? definition.name : name), true)
        }
      } else if (typeof tools.keys === 'function') {
        for (const name of tools.keys()) names.set(String(name), true)
      } else if (typeof tools.values === 'function') {
        for (const definition of tools.values()) {
          if (isObject(definition) && typeof definition.name === 'string') names.set(definition.name, true)
        }
      }
    }
  } catch (error) { /* layer tables are optional */ }
  for (const definition of includedToolDefinitions(layer, scope)) {
    if (isObject(definition) && typeof definition.name === 'string') names.set(definition.name, true)
  }
  return names
}

/**
 * Registered tools a scope currently sees through the tools service layers,
 * including its included registries but before the root's own entries. In a
 * PTC session these are exactly the SDK bindings the root includes; inherited
 * restrictions apply, while the scope's own registrations stay visible.
 */
function visibleServiceToolNames(tools, scope) {
  if (!isObject(tools)) return null
  const layers = tools.layers
  if (!isObject(layers)) return null
  if (typeof layers.chainLayers !== 'function' || typeof layers.peek !== 'function') return null
  try {
    const chain = layers.chainLayers(scope) || []
    const own = layers.peek(scope)
    const inherited = new Map()
    const addAll = (target, source) => {
      for (const name of source.keys()) target.set(name, true)
    }
    addAll(inherited, layerToolNames(layers.global, scope))
    for (const layer of chain) {
      if (layer !== own) addAll(inherited, layerToolNames(layer, scope))
    }
    for (const name of [...inherited.keys()]) {
      let admitted = true
      for (const layer of chain) {
        try {
          if (typeof layer.admits === 'function' && !layer.admits(name)) { admitted = false; break }
        } catch (error) { admitted = false; break }
      }
      if (!admitted) inherited.delete(name)
    }
    if (own !== undefined) addAll(inherited, layerToolNames(own, scope))
    return new Set(inherited.keys())
  } catch (error) { /* layers are optional */ }
  return null
}

function candidateToolSchema(value, fallbackName) {
  let definition = value
  if (isObject(definition) && Array.isArray(definition.definitions) && definition.definitions.length > 0) {
    definition = definition.definitions[0]
  }
  if (!isObject(definition)) return null
  const name = typeof definition.name === 'string' && definition.name.length > 0 ? definition.name : fallbackName
  return modelToolSchema({ ...definition, name })
}

/**
 * The model-facing definitions behind visibleServiceToolNames: a step-time
 * snapshot for PTC SDK bindings, read from the same layer candidates without
 * requiring a later authoritative view. Used by stage() so a tool that appears
 * for one step and disappears before lazy materialization still has its row.
 */
function visibleServiceToolDefinitions(tools, scope) {
  if (!isObject(tools)) return null
  const layers = tools.layers
  if (!isObject(layers)) return null
  if (typeof layers.chainLayers !== 'function' || typeof layers.peek !== 'function') return null
  try {
    const chain = layers.chainLayers(scope) || []
    const own = layers.peek(scope)
    const inherited = new Map()
    const addLayer = (layer) => {
      if (!isObject(layer)) return
      try {
        if (typeof layer.candidates === 'function') {
          const candidates = layer.candidates(scope)
          if (candidates && typeof candidates.entries === 'function') {
            for (const [name, value] of candidates.entries()) {
              const schema = candidateToolSchema(value, name)
              if (schema !== null) inherited.set(schema.name, schema)
            }
            return
          }
        }
      } catch (error) { /* fall back to tables/includes */ }
      try {
        const table = layer.tools
        if (isObject(table)) {
          if (typeof table.entries === 'function') {
            for (const [name, definition] of table.entries()) {
              const schema = candidateToolSchema(definition, name)
              if (schema !== null) inherited.set(schema.name, schema)
            }
          } else if (typeof table.values === 'function') {
            for (const definition of table.values()) {
              const schema = candidateToolSchema(definition, '')
              if (schema !== null) inherited.set(schema.name, schema)
            }
          }
        }
      } catch (error) { /* layer tables are optional */ }
      for (const definition of includedToolDefinitions(layer, scope)) {
        const schema = candidateToolSchema(definition, '')
        if (schema !== null) inherited.set(schema.name, schema)
      }
    }
    addLayer(layers.global)
    for (const layer of chain) {
      if (layer !== own) addLayer(layer)
    }
    for (const name of [...inherited.keys()]) {
      let admitted = true
      for (const layer of chain) {
        try {
          if (typeof layer.admits === 'function' && !layer.admits(name)) { admitted = false; break }
        } catch (error) { admitted = false; break }
      }
      if (!admitted) inherited.delete(name)
    }
    if (own !== undefined) addLayer(own)
    return inherited
  } catch (error) { /* layers are optional */ }
  return null
}

/**
 * DSH 0.3 PTC roots pin their bindings per ToolStep. Use the host's own
 * binding query when available so a capture records exactly the step's SDK
 * bindings (and their definitions), not a later registry view.
 */
function pinnedPtcStepDefinitions(tools, scope, toolStep) {
  if (!isObject(tools) || !isObject(toolStep) || typeof tools.selectBaseRoot !== 'function') return null
  try {
    const root = tools.selectBaseRoot(scope)
    if (!isObject(root) || typeof root.bindings !== 'function') return null
    if (typeof root.declaredBy === 'function' && !root.declaredBy(toolStep)) return null
    const list = root.bindings(scope, toolStep)
    if (!Array.isArray(list)) return null
    const map = new Map()
    for (const definition of list) {
      const schema = candidateToolSchema(definition, '')
      if (schema !== null) map.set(schema.name, schema)
    }
    return map
  } catch (error) { /* fall back to the layer view */ }
  return null
}

/** Prompt section definitions from a grouped Map<string, SectionRegistration[]> layer. */
function layerSectionDefinitions(layer) {
  const out = []
  const sections = isObject(layer) ? layer.sections : null
  if (!isObject(sections) || typeof sections.values !== 'function') return out
  try {
    for (const registrations of sections.values()) {
      if (!Array.isArray(registrations)) continue
      for (const registration of registrations) {
        if (isObject(registration) && isObject(registration.definition) && registration.definition[SHADOW_MARK] !== true) out.push(registration.definition)
      }
    }
  } catch (error) { /* layer is optional */ }
  return out
}

/** Effective prompt section definitions visible to a scope, in layer order. */
function effectivePromptSections(systemPrompt, scope) {
  const result = new Map()
  const layers = systemPrompt && systemPrompt.layers
  if (!isObject(layers)) return result
  const applyLayer = (layer) => {
    const sections = isObject(layer) ? layer.sections : null
    if (!isObject(sections) || typeof sections.values !== 'function') return
    try {
      for (const registrations of sections.values()) {
        if (!Array.isArray(registrations)) continue
        for (const registration of registrations) {
          const definition = isObject(registration) && isObject(registration.definition) ? registration.definition : null
          if (!definition || typeof definition.name !== 'string' || definition[SHADOW_MARK] === true) continue
          result.set(definition.name, definition)
        }
      }
    } catch (error) { /* layer is optional */ }
  }
  applyLayer(layers.global)
  try {
    if (typeof layers.chainLayers === 'function') {
      for (const layer of layers.chainLayers(scope) || []) applyLayer(layer)
    } else if (scope !== undefined && isObject(layers.scoped) && typeof layers.scoped.get === 'function') {
      applyLayer(layers.scoped.get(scope))
    }
  } catch (error) { /* layer chain is optional */ }
  return result
}

/** Evaluate the registered prompt variables for one agent scope. */
function promptVariablesFor(ctx, agent) {
  const values = {}
  try {
    const systemPrompt = ctx && ctx.systemPrompt ? ctx.systemPrompt : null
    const layers = systemPrompt && systemPrompt.layers
    if (!isObject(layers) || typeof layers.merge !== 'function') return values
    const merged = layers.merge(agent, (layer) => layer.variables)
    if (!merged || typeof merged.entries !== 'function') return values
    const context = { scope: agent, agent, session: agent.session, modelSelection: usableSelection(readSelection(agent)) || undefined }
    for (const [name, provider] of merged.entries()) {
      if (typeof name !== 'string' || typeof provider !== 'function') continue
      try {
        const value = provider(context)
        if (typeof value === 'string') values[name] = value
      } catch (error) { /* one provider may need a fuller context */ }
    }
  } catch (error) { /* variables are optional */ }
  return values
}

/**
 * Scoped section shadows needed to make a profile edit effective when the
 * host preset uses a complete prompt section (which the host restores after
 * the waterfall and therefore cannot be changed there).
 */
const joinPromptParts = (...parts) => parts
  .filter((part) => typeof part === 'string' && part.length > 0)
  .join('\n\n')

function wantsCompleteShadow(profile) {
  if (!isObject(profile)) return false
  const channel = isObject(profile.sections) ? profile.sections : null
  const prompt = isObject(profile.prompt) ? profile.prompt : null
  if (channel !== null && ((channel.mode === 'except' && Array.isArray(channel.names) && channel.names.length > 0)
    || (isObject(channel.replace) && Object.keys(channel.replace).length > 0))) return true
  if (prompt !== null && ((typeof prompt.prefix === 'string' && prompt.prefix.trim().length > 0)
    || (typeof prompt.suffix === 'string' && prompt.suffix.trim().length > 0))) return true
  return false
}

function completeShadowPlan(ctx, agent, profile) {
  const sections = effectivePromptSections(ctx && ctx.systemPrompt ? ctx.systemPrompt : null, agent)
  if (sections.size === 0) return []
  const completeDefinitions = []
  for (const definition of sections.values()) {
    if (isObject(definition) && definition.complete === true && typeof definition.name === 'string' && definition.name.length > 0) completeDefinitions.push(definition)
  }
  if (completeDefinitions.length === 0) return []
  const channel = isObject(profile.sections) ? profile.sections : emptyChannel()
  const rawPrefix = isObject(profile.prompt) && typeof profile.prompt.prefix === 'string' ? profile.prompt.prefix.trim() : ''
  const rawSuffix = isObject(profile.prompt) && typeof profile.prompt.suffix === 'string' ? profile.prompt.suffix.trim() : ''
  const variables = promptVariablesFor(ctx, agent)
  const prefix = rawPrefix.length > 0 ? interpolate(rawPrefix, variables) : null
  const suffix = rawSuffix.length > 0 ? interpolate(rawSuffix, variables) : null
  const replacements = isObject(channel.replace) ? channel.replace : {}
  const context = { scope: agent, agent, session: agent && agent.session, modelSelection: usableSelection(readSelection(agent)) || undefined }
  const plan = []
  for (const definition of completeDefinitions) {
    const name = definition.name
    const allowed = channelAllows(channel, name)
    const replacement = Object.prototype.hasOwnProperty.call(replacements, name) ? replacements[name] : undefined
    const isPersonaDefinition = name === 'deployment:persona-prefix' || name === 'deployment:persona-suffix'
    const personaCombined = joinPromptParts(prefix, suffix)
    const personaText = isPersonaDefinition && personaCombined.length > 0 ? personaCombined : null
    const wrappedPersona = !isPersonaDefinition && (prefix !== null || suffix !== null)
    if (allowed && typeof replacement !== 'string' && personaText === null && !wrappedPersona) continue
    const shadow = { ...definition, [SHADOW_MARK]: true }
    let original = ''
    if (typeof definition.text === 'string') original = definition.text
    else if (typeof definition.text === 'function') {
      try {
        const value = definition.text(context)
        if (typeof value === 'string') original = value
      } catch (error) { /* keep the source empty when evaluation is unavailable */ }
    }
    shadow[SHADOW_SOURCE] = original
    if (personaText !== null) {
      shadow.text = personaText
      shadow.interpolate = false
      shadow.complete = allowed ? definition.complete === true : false
    } else if (!allowed) {
      // Release the complete role but keep the source text so the waterfall
      // can withdraw it while the capture still shows the original text.
      shadow.complete = false
    } else if (wrappedPersona) {
      // A complete prompt is restored as the whole prompt, so a non-persona
      // complete definition still has to carry the profile's persona
      // prefix/suffix instead of dropping them.
      const base = typeof replacement === 'string' ? interpolate(replacement, variables) : original
      shadow.text = joinPromptParts(prefix, base, suffix)
      shadow.interpolate = false
    } else if (typeof replacement === 'string') {
      shadow.text = interpolate(replacement, variables)
      shadow.interpolate = false
    } else {
      shadow.complete = false
    }
    plan.push(shadow)
  }
  plan.sort((left, right) => String(left.name).localeCompare(String(right.name)))
  return plan
}

/** Names admitted by the current step, from its toolStep declarations. */
function admittedToolNames(context) {
  if (!isObject(context)) return null
  try {
    const toolStep = context.toolStep
    if (isObject(toolStep) && Array.isArray(toolStep.declarations)) {
      const names = toolStep.declarations
        .map((definition) => String(isObject(definition) && definition.name ? definition.name : ''))
        .filter((name) => name.length > 0)
      // An empty declarations array is a legitimate step admitting no tools,
      // not missing selection data.
      return new Set(names)
    }
  } catch (error) { /* step selection is optional */ }
  return null
}

const clampText = (value) => {
  return typeof value === 'string' ? value : ''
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
  if (path.length === 0) return ''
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

const usableSelection = (selection) => isObject(selection) && typeof selection.model === 'string' && selection.model.length > 0
  ? selection
  : null

/** The model a session last resolved, used when no live agent/registry exists. */
const storedSelection = (entry) => isObject(entry) && typeof entry.model === 'string' && entry.model.length > 0
  ? { model: entry.model, provider: typeof entry.provider === 'string' ? entry.provider : undefined }
  : null

/**
 * Stable identity for a copied event prefix. Message ids are the strongest
 * witness: a fork seed copies the source events verbatim, so the same id at the
 * same position proves the prefix came from that session.
 */
function eventSignature(events) {
  return events.map((event) => {
    if (event && typeof event.id === 'string' && event.id.length > 0) return event.id
    return String(event && event.type) + ':' + String(event && event.seq) + ':' + String(event && event.time)
  }).join('|')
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

/** The direct parent a subagent header records, for both a fresh spawn and a fork. */
function subagentParentOf(session) {
  const header = isObject(session) ? session.header : null
  if (!isObject(header) || header.origin !== 'subagent') return null
  return typeof header.parentSession === 'string' && header.parentSession.length > 0 ? header.parentSession : null
}

function selectionForSession(ctx, sessionId) {
  let agent = null
  try {
    const registry = optionalService(ctx, 'agents')
    agent = registry && typeof registry.get === 'function' ? registry.get(sessionId) : null
  } catch (error) { /* registry is optional for diagnostics */ }
  const current = readSelection(agent)
  if (isObject(current) && typeof current.model === 'string') return current
  try {
    const projections = typeof ctx.get === 'function' ? ctx.get('sessionProjections') : null
    const session = agent && agent.session ? agent.session : null
    if (projections && session && typeof projections.getProjections === 'function') {
      let cut = null
      try { cut = projections.getProjections(session, ['modelSelection']) } catch (error) { cut = projections.getProjections(session) }
      const value = cut && cut.values ? cut.values.modelSelection : null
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

// MCP entries carry their server in the registered name, not in the host's
// provenance API. Derive it once so sections, contexts and tools from the same
// server share a group instead of piling every MCP entry into one bucket.
function mcpServerOf(channel, name) {
  if (channel === 'tools') {
    if (!name.startsWith('mcp__')) return ''
    const rest = name.slice(5)
    const end = rest.indexOf('__')
    return end > 0 ? rest.slice(0, end) : (rest.split('_')[0] || 'mcp')
  }
  if (name.startsWith('mcp:')) {
    const rest = name.slice(4)
    const end = rest.indexOf(':')
    return end >= 0 ? rest.slice(0, end) : rest
  }
  if (name === 'mcp-resource-servers') return 'resource-servers'
  return ''
}

function groupOf(channel, name) {
  if (channel === 'messages') return name
  if (channel === 'skills') return 'skills'
  const server = mcpServerOf(channel, name)
  if (server.length > 0) return server
  if (channel === 'tools') {
    const head = name.split('_')[0]
    return head.length > 0 ? head : 'core'
  }
  const head = name.split(':')[0]
  return head.length > 0 ? head : 'other'
}

// First-party prompt namespaces. Tool provenance is not exposed by the host
// (the model-facing schema keeps only name/description/parameters), so tools are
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

function originOf(channel, name, presetId) {
  if (channel === 'messages') return { origin: 'message', provider: name }
  if (channel === 'skills') return typeof presetId === 'string' && presetId.length > 0
    ? { origin: 'preset', provider: presetId }
    : { origin: 'skill', provider: 'skill catalog' }
  const server = mcpServerOf(channel, name)
  if (server.length > 0) return { origin: 'mcp', provider: server }
  if (typeof presetId === 'string' && presetId.length > 0) return { origin: 'preset', provider: presetId }
  if (channel === 'tools') return { origin: 'builtin', provider: 'host' }
  const head = name.split(':')[0]
  return HOST_NAMESPACES.has(head) ? { origin: 'builtin', provider: 'host' } : { origin: 'plugin', provider: head || 'plugin' }
}

// A pre-step injection source kind belongs to the agent preset only when the
// running preset declares the module that emits it. Host-plane injectors such
// as runtime-context, schedule and model-selection keep the generic session
// injection origin even when a preset mounts related tools.
const PRESET_MESSAGE_MODULES = {
  'time-context': ['time-context'],
  'agent-instructions': ['agent-instructions'],
  'plan-mode': ['plan-mode'],
  'skill-catalog': ['tool-skill'],
  'skill-invocation': ['tool-skill'],
  'tool-jobs': ['tool-jobs'],
  'compact-checkpoint': ['compaction-basic'],
  'repeat-tool-reminder': ['repeat-tool-reminder'],
  'tmux-context': ['tmux-context'],
  'tool-goal': ['tool-goal'],
  'latest-reminder': ['latest-reminder'],
  'todo-reminder': ['tool-todo'],
}

// Reverse view used for the global inventory: a declared preset row advertises
// the injection kinds it can emit even before a live step has captured one.
const PRESET_MODULE_MESSAGES = new Map()
for (const [kind, modules] of Object.entries(PRESET_MESSAGE_MODULES)) {
  for (const moduleName of modules) {
    if (!PRESET_MODULE_MESSAGES.has(moduleName)) PRESET_MODULE_MESSAGES.set(moduleName, [])
    PRESET_MODULE_MESSAGES.get(moduleName).push(kind)
  }
}

// Host-plane core injections that exist in a base-backed composition; they
// are listed as placeholders until a live step captures their text.
const HOST_MESSAGE_KINDS = [
  'runtime-context', 'model-selection', 'working-directory', 'tool-registry',
  'schedule', 'goal', 'compact-checkpoint', 'user-approval', 'user-question-reply',
  'subagent-settled', 'agent-message', 'team-message', 'session-reference',
  'ptc-mode', 'action-cards', 'skill-invocation', 'repeat-tool-reminder',
  'tmux-context', 'tool-goal', 'latest-reminder', 'todo-reminder',
  'session-auto-resume', 'cua-activity', 'cua-inputs-released', 'cua-held-inputs',
  'cordis-host-runner', 'webhook',
]

// Every captured injection kind is presented as toggleable. Direct session
// appends still cannot be retracted from history, but their future pre-step
// copies and every other decision injection can be filtered.
const IMMUTABLE_MESSAGE_KINDS = new Set()
const NON_INJECTION_MESSAGE_KINDS = new Set([
  'user', 'assistant', 'model', 'tool', 'retry', 'system-prompt',
])
const SUPPRESSIBLE_MESSAGE_KINDS = new Set(
  [...Object.keys(PRESET_MESSAGE_MODULES), ...HOST_MESSAGE_KINDS]
    .filter((kind) => !IMMUTABLE_MESSAGE_KINDS.has(kind)),
)

function isSuppressibleMessageKind(kind, fromDecision) {
  if (typeof kind !== 'string' || kind.length === 0) return false
  if (NON_INJECTION_MESSAGE_KINDS.has(kind)) return false
  if (IMMUTABLE_MESSAGE_KINDS.has(kind)) return false
  return fromDecision === true || SUPPRESSIBLE_MESSAGE_KINDS.has(kind)
}

function moduleStem(moduleName) {
  const base = String(moduleName || '').split('/').pop() || ''
  return base.replace(/^dsh-/, '').replace(/-(?:bundle|plugin)$/, '')
}

function presetOwnsMessageKind(rows, kind) {
  const expected = PRESET_MESSAGE_MODULES[kind]
  if (!Array.isArray(expected)) return false
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!isObject(row) || row.enabled === false) continue
    if (expected.indexOf(moduleStem(row.moduleName)) >= 0) return true
  }
  return false
}

function messageOrigin(kind, owner) {
  const presetId = isObject(owner) && typeof owner.presetId === 'string' && owner.presetId.length > 0 ? owner.presetId : null
  if (presetId !== null && presetOwnsMessageKind(owner.rows, kind)) return { origin: 'preset', provider: presetId }
  return { origin: 'message', provider: kind }
}

function filterDecisionMessages(decision, channel) {
  if (!isObject(decision) || !Array.isArray(decision.messages)) return decision
  if (!isObject(channel) || channel.mode !== 'except' || !Array.isArray(channel.names) || channel.names.length === 0) return decision
  const excluded = new Set(channel.names)
  const messages = []
  let changed = false
  for (const message of decision.messages) {
    const source = message && message.source
    const kind = source && typeof source.kind === 'string' ? source.kind : null
    if (kind !== null && isSuppressibleMessageKind(kind, true) && excluded.has(kind)) {
      changed = true
      continue
    }
    messages.push(message)
  }
  return changed ? { ...decision, messages } : decision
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

function messageRow(message, step, owner, channel, fromDecision) {
  const source = message && message.source
  if (!source || typeof source.kind !== 'string') return null
  // A prompt is user content, not a session injection. Keeping it here both
  // mislabels it in the "会话注入" channel and copies conversation text into
  // the global catalog, where it can surface under another session.
  if (source.kind === 'user' || source.kind === 'assistant') return null
  const text = messageText(message)
  if (text.trim().length === 0) return null
  const origin = messageOrigin(source.kind, owner)
  const suppressible = isSuppressibleMessageKind(source.kind, fromDecision)
  const on = suppressible ? channelAllows(channel, source.kind) : true
  return {
    name: source.kind,
    channel: 'messages',
    group: source.kind,
    origin: origin.origin,
    provider: origin.provider,
    chars: text.length,
    on,
    blocked: !on,
    suppressible,
    overridden: false,
    text: clampText(text),
    source: clampText(text),
    step: typeof step === 'number' ? step : null,
    at: Date.now(),
  }
}

function messageRows(decision, step, owner, channel) {
  const rows = []
  const list = decision && Array.isArray(decision.messages) ? decision.messages : []
  for (const message of list) {
    const row = messageRow(message, step, owner, channel, true)
    if (row !== null) rows.push(row)
  }
  return rows
}

// ---------------------------------------------------------------- data model
function emptyChannel() {
  return { mode: 'all', names: [], replace: safeMap() }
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
    messages: emptyChannel(),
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
      if (typeof name !== 'string') continue
      const trimmed = name.trim()
      if (trimmed.length === 0 || names.indexOf(trimmed) >= 0) continue
      names.push(trimmed)
    }
    channel.names = names
  }
  if (isObject(raw.replace)) {
    for (const [key, value] of Object.entries(raw.replace)) {
      if (typeof key !== 'string' || key.trim().length === 0) continue
      if (typeof value !== 'string') continue
      channel.replace[key.trim()] = clampText(value)
    }
  }
  // An empty exclusion list excludes nothing, so it is just "all".
  if (channel.mode === 'except' && channel.names.length === 0) channel.mode = 'all'
  if (channel.mode === 'all') channel.names = []
  return channel
}

function normalizeProfile(raw, fallbackId) {
  // The caller owns the identity: a persisted profile map key or a validated
  // RPC id must win over whatever `raw.id` says, otherwise a mismatched field
  // makes snapshot() look the profile up under an id that does not exist.
  const rawId = isObject(raw) && typeof raw.id === 'string' && raw.id.trim().length > 0 ? raw.id.trim() : fallbackId
  const id = typeof fallbackId === 'string' && fallbackId.trim().length > 0 ? fallbackId.trim() : rawId
  const label = isObject(raw) && typeof raw.label === 'string'
    ? raw.label.trim()
    : id
  const profile = emptyProfile(id, label)
  if (!isObject(raw)) return profile
  if (typeof raw.description === 'string') profile.description = raw.description
  profile.sections = normalizeChannel(raw.sections)
  profile.contexts = normalizeChannel(raw.contexts)
  profile.skills = normalizeChannel(raw.skills)
  profile.tools = normalizeChannel(raw.tools)
  profile.messages = normalizeChannel(raw.messages)
  if (isObject(raw.prompt)) {
    if (typeof raw.prompt.prefix === 'string') profile.prompt.prefix = clampText(raw.prompt.prefix)
    if (typeof raw.prompt.suffix === 'string') profile.prompt.suffix = clampText(raw.prompt.suffix)
  }
  // v5+ records the tree edge explicitly so a legacy root whose id merely looks
  // like "codex-2" cannot be mistaken for a branch of "codex" on a later load.
  if (Object.prototype.hasOwnProperty.call(raw, 'parentId')) {
    const parentId = typeof raw.parentId === 'string' ? raw.parentId.trim() : ''
    profile.parentId = parentId.length > 0 && parentId !== id ? parentId : null
  }
  return profile
}

/**
 * Structural check for user-submitted profiles. Values stay tolerant and are
 * normalized without dropping entries or truncating text.
 */
function validateSubmittedProfile(raw) {
  if (!isObject(raw)) throw new Error('profile is required')
  for (const channel of PROFILE_CHANNELS) {
    if (raw[channel] !== undefined && !isObject(raw[channel])) throw new Error('profile ' + channel + ' must be an object')
  }
}

/** Parent is the longest existing profile id followed by one numeric segment. */
function profileParentId(id, ids) {
  let parent = null
  if (typeof id !== 'string') return null
  for (const candidate of ids) {
    if (candidate === id || !id.startsWith(candidate + '-')) continue
    const rest = id.slice(candidate.length + 1)
    if (!/^\d+$/.test(rest)) continue
    if (parent === null || candidate.length > parent.length) parent = candidate
  }
  return parent
}

/**
 * The persisted tree edge. v5+ stores `parentId` directly; older documents fall
 * back to the id convention (only v4 is migrated that way, see normalizeState).
 * A missing parent resolves to null so a deleted parent cannot keep a branch
 * dangling.
 */
function profileParentOf(profiles, id) {
  const profile = ownProfile(profiles, id)
  if (!isObject(profile)) return null
  if (Object.prototype.hasOwnProperty.call(profile, 'parentId')) {
    return typeof profile.parentId === 'string' && profile.parentId.length > 0
      && profile.parentId !== id && ownProfile(profiles, profile.parentId) !== null
      ? profile.parentId
      : null
  }
  return profileParentId(id, Object.keys(profiles))
}

/** Every profile id in the subtree rooted at `rootId`, root included. */
function profileSubtreeIds(profiles, rootId) {
  const ids = new Set(Object.keys(profiles))
  if (!ids.has(rootId)) return []
  const result = []
  for (const id of ids) {
    let cursor = id
    const seen = new Set()
    while (typeof cursor === 'string' && ids.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor)
      if (cursor === rootId) {
        result.push(id)
        break
      }
      cursor = profileParentOf(profiles, cursor)
    }
  }
  return result
}

/** Depth through the persisted edge, not the id convention. */
function profileTreeDepth(profiles, id, seen = new Set()) {
  if (seen.has(id)) return 0
  const parent = profileParentOf(profiles, id)
  if (parent === null) return 0
  seen.add(id)
  return 1 + profileTreeDepth(profiles, parent, seen)
}

/**
 * Profiles are independent: a branch starts as a copy of its source and can
 * then be edited freely. `parentId` only drives the tree display and deletion
 * cascade, so no ownership or merge pass is needed.
 */
function renormalizeDescendants(state, rootId) {
  if (ownProfile(state.profiles, rootId) === null) return
  const descendants = profileSubtreeIds(state.profiles, rootId)
    .filter((id) => id !== rootId)
    .sort((left, right) => profileTreeDepth(state.profiles, left) - profileTreeDepth(state.profiles, right))
  for (const id of descendants) {
    const profile = state.profiles[id]
    if (!isObject(profile)) continue
    delete profile.own
    profile.parentId = profileParentOf(state.profiles, id)
  }
}

function effectiveProfile(state, id) {
  const stored = isObject(state) ? ownProfile(state.profiles, id) : null
  if (stored === null) return null
  const result = { ...stored, parentId: profileParentOf(state.profiles, id) }
  delete result.own
  return result
}

function parentForSubmission(state, profile, ids, raw = null) {
  const existing = ownProfile(state.profiles, profile.id)
  if (existing !== null) return profileParentOf(state.profiles, profile.id)
  const known = (id) => ownProfile(state.profiles, id) !== null || (Array.isArray(ids) && ids.includes(id))
  if (Object.prototype.hasOwnProperty.call(profile, 'parentId')) {
    const explicit = typeof profile.parentId === 'string' ? profile.parentId.trim() : ''
    return explicit.length > 0 && explicit !== profile.id && known(explicit) ? explicit : null
  }
  // A 0.3 client creates branches with `own` but no explicit edge; keep the
  // id convention fallback for that shape only.
  if (!isObject(profile.own) && !(isObject(raw) && isObject(raw.own))) return null
  const parentId = profileParentId(profile.id, ids)
  return parentId !== null && known(parentId) ? parentId : null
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
  // Captures persisted before the messages channel gained toggles carry no
  // suppressible marker. Default it by the known immutable kinds so an old
  // catalog cannot make host-written messages appear switchable.
  capture.messages = capture.messages.map((row) => {
    if (typeof row.suppressible === 'boolean') return row
    const kind = typeof row.name === 'string' ? row.name : ''
    return { ...row, suppressible: kind.length > 0 && !IMMUTABLE_MESSAGE_KINDS.has(kind) }
  })
  if (!isObject(capture.totals)) capture.totals = { ...EMPTY_TOTALS }
  if (!isObject(capture.host)) capture.host = { ...EMPTY_HOST }
  return capture
}

function normalizeBindingModel(value) {
  if (typeof value !== 'string') return ''
  return value.trim()
}

/** Rows touching both workspace and model are the specific ones. */
function bindingRank(binding) {
  return binding.workspace.length > 0 && binding.model.length > 0 ? 2 : 1
}

/**
 * Single-field rows are fallbacks, so they render and resolve after every
 * both-field row while keeping their relative order. The sort is stable.
 */
function orderBindings(bindings) {
  return bindings.slice().sort((left, right) => bindingRank(right) - bindingRank(left))
}

function normalizeBinding(raw, profiles, usedIds) {
  if (!isObject(raw)) return null
  const rawWorkspace = typeof raw.workspace === 'string'
    ? raw.workspace
    : (typeof raw.path === 'string' ? raw.path : '')
  const workspace = normalizeWorkspacePath(rawWorkspace)
  const model = normalizeBindingModel(raw.model)
  if (workspace.length === 0 && model.length === 0) return null
  const profile = typeof raw.profile === 'string' ? raw.profile.trim() : ''
  if (profile.length === 0 || ownProfile(profiles, profile) === null) return null
  let id = typeof raw.id === 'string' && raw.id.trim().length > 0 ? raw.id.trim() : 'b' + Math.random().toString(36).slice(2, 10)
  if (usedIds.has(id)) {
    id = 'b' + Math.random().toString(36).slice(2, 10)
  }
  usedIds.add(id)
  return { id, workspace, model, profile }
}

function normalizeBindings(raw, profiles) {
  const bindings = []
  if (!Array.isArray(raw)) return { bindings, dropped: 0 }
  const usedIds = new Set()
  for (const row of raw) {
    const binding = normalizeBinding(row, profiles, usedIds)
    if (binding === null) continue
    bindings.push(binding)
  }
  return { bindings: orderBindings(bindings), dropped: 0 }
}

/** v3 and older kept workspace and model bindings in two arrays. */
function rawBindingsOf(raw) {
  if (!isObject(raw)) return []
  const version = Number(raw.version)
  // v5 already stores the unified table; only v3 and older need the legacy fold.
  if (Number.isFinite(version) && version >= 5) return Array.isArray(raw.bindings) ? raw.bindings : []
  const list = []
  if (Array.isArray(raw.workspaceBindings)) {
    for (const row of raw.workspaceBindings) {
      if (!isObject(row)) continue
      list.push({ ...row, workspace: typeof row.path === 'string' ? row.path : '' })
    }
  }
  if (Array.isArray(raw.bindings)) {
    for (const row of raw.bindings) {
      if (!isObject(row)) continue
      // v3 model bindings defaulted a missing/blank model to "*". Preserve
      // that when they are folded into the merged table.
      if ((typeof row.workspace !== 'string' || row.workspace.trim().length === 0)
        && (typeof row.model !== 'string' || row.model.trim().length === 0)) {
        list.push({ ...row, model: '*' })
      } else {
        list.push(row)
      }
    }
  }
  return list
}

function modelMatches(pattern, model) {
  if (typeof pattern !== 'string' || pattern.length === 0 || pattern === '*') return true
  if (typeof model !== 'string' || model.length === 0) return false
  if (pattern.endsWith('*')) return model.startsWith(pattern.slice(0, -1))
  return pattern === model
}

/** One row matches when every field it fills matches the session. */
function bindingMatches(binding, selection, workspacePath) {
  if (!isObject(binding)) return false
  const workspace = typeof binding.workspace === 'string' ? binding.workspace : ''
  const model = typeof binding.model === 'string' ? binding.model : ''
  if (workspace.length > 0) {
    const key = workspacePathKey(workspacePath)
    if (key.length === 0 || key !== workspacePathKey(workspace)) return false
  }
  return model.length === 0 || modelMatches(model, isObject(selection) ? selection.model : '')
}

function normalizeState(raw) {
  const state = { version: STATE_VERSION, defaultProfile: 'default', profiles: safeMap(), bindings: [], sessions: safeMap() }
  // Refuse a state document from a newer plugin instead of silently coercing it
  // back to this format on the next write.
  const version = isObject(raw) ? Number(raw.version) : NaN
  if (Number.isFinite(version) && version > STATE_VERSION) {
    logFailure('state normalize: state.json version is newer than supported; starting from defaults', { version, supported: STATE_VERSION })
    raw = null
  }
  if (isObject(raw) && isObject(raw.profiles)) {
    for (const [id, value] of Object.entries(raw.profiles)) {
      if (typeof id !== 'string' || id.length === 0) continue
      // The map key is the identity. A mismatched raw.id must never produce a
      // profile that snapshot() cannot find back under its own key.
      state.profiles[id] = normalizeProfile(isObject(value) ? { ...value, id } : value, id)
    }
  }
  if (Object.keys(state.profiles).length === 0) {
    state.profiles.default = emptyProfile('default', 'Default')
  }
  // Resolve the tree before normalizing branches. v5+ stores parentId
  // explicitly; only v4 used the id convention for full branch configs, and
  // its profiles are reduced to an `own` delta. v1-v3 had no branches at all,
  // so a legacy root such as "codex-2" must stay a root instead of being
  // merged into "codex" on upgrade.
  const profileIds = Object.keys(state.profiles)
  const inferBranches = Number.isFinite(version) && Math.floor(version) === 4
  const parentById = new Map()
  for (const id of profileIds) {
    const profile = state.profiles[id]
    let parentId = null
    if (Object.prototype.hasOwnProperty.call(profile, 'parentId')) {
      parentId = typeof profile.parentId === 'string' && profile.parentId.length > 0
        && profile.parentId !== id && ownProfile(state.profiles, profile.parentId) !== null
        ? profile.parentId
        : null
    } else if (inferBranches || isObject(profile.own)) {
      // v4 stored full branch configs without `own`; a pre-release v5 build
      // wrote `own` before parentId existed. Both can still be inferred from id.
      parentId = profileParentId(id, profileIds)
    }
    parentById.set(id, parentId)
  }
  // Break cyclic persisted edges instead of carrying a loop into the client
  // and the runtime. One edge per detected cycle is dropped to make it a root.
  for (let pass = 0; pass < profileIds.length; pass += 1) {
    let broke = false
    for (const start of profileIds) {
      const path = []
      const index = new Map()
      let cursor = start
      while (cursor !== null && parentById.get(cursor) !== null && parentById.get(cursor) !== undefined && !index.has(cursor)) {
        index.set(cursor, path.length)
        path.push(cursor)
        cursor = parentById.get(cursor) || null
      }
      if (cursor !== null && index.has(cursor)) {
        const victim = path[path.length - 1]
        parentById.set(victim, null)
        broke = true
        logFailure('state normalize: cyclic profile parentId cleared', { profile: victim })
      }
    }
    if (!broke) break
  }
  const depthById = new Map()
  const depthOf = (id, seen = new Set()) => {
    if (depthById.has(id)) return depthById.get(id)
    if (seen.has(id)) return 0
    const parentId = parentById.get(id) || null
    if (parentId === null) return 0
    seen.add(id)
    const depth = 1 + depthOf(parentId, seen)
    depthById.set(id, depth)
    return depth
  }
  // Write every edge first: effectiveProfile() reads parentId, so a child must
  // never observe an ancestor that has not recorded its own edge yet.
  for (const id of profileIds) state.profiles[id].parentId = parentById.get(id) || null
  const orderedProfiles = profileIds.slice().sort((left, right) => depthOf(left) - depthOf(right))
  for (const id of orderedProfiles) {
    const profile = state.profiles[id]
    const parentId = parentById.get(id) || null
    delete profile.own
    profile.parentId = parentId
  }
  if (isObject(raw) && (Array.isArray(raw.bindings) || Array.isArray(raw.workspaceBindings))) {
    const normalized = normalizeBindings(rawBindingsOf(raw), state.profiles)
    state.bindings = normalized.bindings
  }
  if (isObject(raw) && isObject(raw.sessions)) {
    for (const [sessionId, value] of Object.entries(raw.sessions)) {
      if (typeof sessionId !== 'string' || sessionId.length === 0) continue
      if (!isObject(value) || typeof value.profile !== 'string') continue
      // Sessions follow the live profile by name. v1 documents also carried a
      // frozen copy of the profile; it is intentionally dropped on load so a
      // frequently edited preset does not multiply through every session.
      const entry = { profile: value.profile, mode: value.mode === 'manual' ? 'manual' : 'auto', at: Number.isFinite(value.at) ? value.at : Date.now() }
      if (typeof value.provider === 'string' && value.provider.length > 0) entry.provider = value.provider
      if (typeof value.model === 'string' && value.model.length > 0) entry.model = value.model
      if (typeof value.workspace === 'string' && value.workspace.length > 0) entry.workspace = normalizeWorkspacePath(value.workspace)
      state.sessions[sessionId] = entry
    }
  }
  if (typeof raw?.defaultProfile === 'string' && ownProfile(state.profiles, raw.defaultProfile) !== null) state.defaultProfile = raw.defaultProfile
  else state.defaultProfile = Object.keys(state.profiles)[0]
  for (const binding of state.bindings) if (ownProfile(state.profiles, binding.profile) === null) binding.profile = state.defaultProfile
  for (const [sessionId, value] of Object.entries(state.sessions)) {
    if (value.profile !== 'auto' && ownProfile(state.profiles, value.profile) === null) delete state.sessions[sessionId]
  }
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
  const inputComplete = (assembly.sections || []).find((section) => isObject(section) && typeof section.name === 'string' && section.complete === true) || null
  const sections = []
  for (const section of assembly.sections || []) {
    if (!isObject(section) || typeof section.name !== 'string') continue
    if (!channelAllows(profile.sections, section.name)) {
      // DSH 0.3 keeps a previously admitted section when the waterfall omits
      // it; an active empty section is what withdraws its instructions.
      // Retirement notices are host lifecycle output and must pass through.
      sections.push(section.retire === true ? section : { ...section, text: '', interpolate: false })
      continue
    }
    const replacement = isObject(profile.sections) && isObject(profile.sections.replace)
      ? profile.sections.replace[section.name]
      : undefined
    if (typeof replacement === 'string') {
      // Resolve known variables here and disable host interpolation so a
      // literal {{unknown}} the user typed cannot make renderPrompt throw.
      sections.push({ ...section, text: interpolate(replacement, variables), interpolate: false })
    } else {
      sections.push(section)
    }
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
    const replacement = isObject(profile.contexts) && isObject(profile.contexts.replace)
      ? profile.contexts.replace[context.name]
      : undefined
    if (typeof replacement === 'string') {
      contexts.push({ ...context, text: interpolate(replacement, variables), interpolate: false })
    } else {
      contexts.push(context)
    }
  }
  // A complete prompt section is restored by the host after the waterfall, so
  // it remains the sole section regardless of waterfall edits. A profile can
  // change it through a scoped section shadow installed by applyScoped.
  return { ...assembly, sections: inputComplete !== null ? [inputComplete] : sections, contexts }
}

// ---------------------------------------------------------------- store
function dataHome() {
  const configured = process.env.DSH_HOME
  if (typeof configured === 'string' && configured.trim().length > 0) return resolvePath(configured)
  return join(homedir(), '.dsh')
}

// Persisted plugin state lives beside the other DSH storages. Older releases
// wrote directly under $DSH_HOME/context-presets; that path is still read once
// and migrated on the next write, but never written again.
const storageRoot = () => join(dataHome(), 'storages', name)
const legacyRoot = () => join(dataHome(), 'context-presets')
const statePath = () => join(storageRoot(), 'state.json')
const legacyStatePath = () => join(legacyRoot(), 'state.json')
const catalogPath = () => join(storageRoot(), 'catalog.json')
const legacyCatalogPath = () => join(legacyRoot(), 'catalog.json')

async function readStorageFileInfo(primary, legacy) {
  try {
    return { text: await readFile(primary, 'utf8'), path: primary }
  } catch (error) {
    if (!error || error.code !== 'ENOENT' || typeof legacy !== 'string') throw error
    try {
      const info = await stat(legacy)
      return { text: await readFile(legacy, 'utf8'), path: legacy, info }
    } catch (fallback) {
      if (fallback && fallback.code === 'ENOENT') return null
      throw fallback
    }
  }
}

async function statStorageFile(paths) {
  for (const path of paths) {
    try {
      return { path, info: await stat(path) }
    } catch (error) {
      // A missing file is the only condition that may fall through to the
      // legacy path. Every other failure (EACCES, EIO) must be reported: the
      // caller then refuses to replace an unreadable state with defaults.
      if (!error || error.code === 'ENOENT') continue
      logFailure('state stat failed', { path }, error)
      return { error }
    }
  }
  return null
}

const fileStamp = (path, info) => [
  path, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs,
].join(':')

// Only retire the exact source of a completed migration. A primary file that
// already existed tells us nothing about the provenance of a legacy sibling.
async function retireLegacyFile({ path, info, text }) {
  try {
    const current = await stat(path)
    if (['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].some((key) => current[key] !== info[key])) {
      logFailure('legacy file changed during migration; leaving it in place', { path })
      return
    }
    if (typeof text === 'string') {
      // Metadata granularity can collapse two same-size writes into one
      // timestamp; compare the loaded text as the authoritative guard.
      let currentText = null
      try {
        currentText = await readFile(path, 'utf8')
      } catch (error) {
        if (error && error.code === 'ENOENT') {
          logFailure('legacy file changed during migration; leaving it in place', { path })
          return
        }
        throw error
      }
      if (currentText !== text) {
        logFailure('legacy file changed during migration; leaving it in place', { path })
        return
      }
    }
    await rename(path, path + '.migrated')
  } catch (error) {
    if (error && error.code !== 'ENOENT') logFailure('legacy file cleanup failed', { path }, error)
  }
}

const LOCK_ATTEMPTS = 12
const processAlive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code !== 'ESRCH'
  }
}

export class Store {
  constructor(ctx) {
    this.ctx = ctx
    this.state = null
    this.readyPromise = null
    this.chain = Promise.resolve()
    this.stamp = null
    this.futureVersion = false
    this.legacySource = null
    // Set when state.json exists but could not be stat'ed, read or parsed.
    // Every write is refused until a later refresh succeeds, so a transient
    // read failure can never be replaced by an in-memory default state.
    this.loadFailed = false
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

  /** Read the state document; separated so tests can pause a stale read. */
  async readStateFile(path) {
    return readFile(path, 'utf8')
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
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const found = await statStorageFile([statePath(), legacyStatePath()])
      if (found === null) {
        this.stamp = null
        this.loadFailed = false
        this.futureVersion = false
        this.legacySource = null
        if (this.state === null) {
          this.state = normalizeState(null)
          this.bump()
        }
        return
      }
      if (found.error) {
        // The file may exist but cannot be inspected. Keep the last good state
        // (or a read-only default) and refuse to write until it is readable.
        this.loadFailed = true
        this.legacySource = null
        this.stamp = null
        if (this.state === null) {
          this.state = normalizeState(null)
          this.bump()
        }
        return
      }
      const stamp = fileStamp(found.path, found.info)
      if (this.state !== null && !this.loadFailed && this.stamp === stamp) return
      this.legacySource = null
      let raw
      try {
        // Read the exact path that was stat'ed. readStorageFileInfo's legacy
        // fallback would hide which file produced the document, and a stale
        // legacy copy must never silently replace the authoritative one.
        raw = JSON.parse(await this.readStateFile(found.path))
      } catch (error) {
        if (error && error.code === 'ENOENT') continue
        if (error instanceof SyntaxError) {
          // JSON.parse can quote private input in both the message and the stack.
          // Only accept a numeric offset from the parser's location suffix.
          const position = /\bat position (\d{1,10})(?: \(line \d+ column \d+\))?$/.exec(error.message)?.[1]
          logFailure('state JSON parse failed', { path: found.path, type: 'SyntaxError', position })
        } else {
          logFailure('state read failed', { path: found.path }, error)
        }
        this.loadFailed = true
        this.stamp = null
        if (this.state === null) {
          this.state = normalizeState(null)
          this.bump()
        }
        return
      }
      // A concurrent commit or another DSH instance can replace the file
      // between the stat above and readFile. Re-stat after reading and only
      // publish the parsed document when it is still the same file revision:
      // otherwise the stale text would overwrite a newer in-memory state.
      let current
      try {
        current = await stat(found.path)
      } catch (error) {
        if (error && error.code === 'ENOENT') continue
        logFailure('state stat after read failed', { path: found.path }, error)
        this.loadFailed = true
        this.stamp = null
        if (this.state === null) {
          this.state = normalizeState(null)
          this.bump()
        }
        return
      }
      if (fileStamp(found.path, current) !== stamp) continue
      if (!isObject(raw)) {
        // A readable file that is not a state document is corruption, not an
        // empty state. Treat it like a parse failure and never migrate it.
        logFailure('state.json is not an object; refusing to overwrite it', { path: found.path })
        this.loadFailed = true
        this.stamp = null
        if (this.state === null) {
          this.state = normalizeState(null)
          this.bump()
        }
        return
      }
      const version = Number(raw.version)
      if (Number.isFinite(version) && version > STATE_VERSION) {
        // Never coerce a newer document back to this format on the next write.
        this.futureVersion = true
        this.stamp = stamp
        this.loadFailed = false
        logFailure('state.json version is newer than supported; refusing to overwrite it', { path: found.path, version, supported: STATE_VERSION })
        if (this.state === null) {
          this.state = normalizeState(null)
          this.bump()
        }
        return
      }
      this.futureVersion = false
      this.loadFailed = false
      const fromLegacy = found.path !== statePath()
      this.legacySource = fromLegacy ? found : null
      const needsMigration = fromLegacy || (Number(raw.version) < STATE_VERSION
        || Object.values(isObject(raw.sessions) ? raw.sessions : {}).some((value) => isObject(value) && isObject(value.snapshot)))
      this.state = normalizeState(raw)
      this.stamp = stamp
      this.bump()
      if (needsMigration) {
        // Rewrite an older document (frozen v1 snapshots, v2 without workspace
        // bindings, v3 with two binding arrays, v5 without the messages channel) as the
        // current version without waiting for the next
        // panel edit. The lock/refresh in mutate() keeps this safe when two DSH
        // instances share the file. Only a successfully parsed document reaches
        // this point, so a corrupt legacy file is never replaced by defaults.
        setTimeout(() => { this.mutate(() => {}).catch((error) => logFailure('state migration failed', { path: found.path }, error)) }, 0)
      }
      return
    }
    // The file kept changing underneath every read. Keep the last good state;
    // clearing the stamp makes the next refresh try again.
    this.stamp = null
  }

  /**
   * Cross-process exclusive write lock. Lock contention, permission errors and
   * I/O failures are errors: a mutation must never fall back to an unlocked
   * write while another writer may still own the file. A lock whose recorded
   * pid no longer exists is reclaimed; locks held by a live process are never
   * stolen by age. Release verifies our own token so a replaced lock is not
   * deleted.
   */
  async acquireLock() {
    const path = statePath() + '.lock'
    try {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    } catch (error) {
      const wrapped = new Error('state lock directory unavailable')
      wrapped.code = error && (error.code === 'EACCES' || error.code === 'EPERM')
        ? 'context-presets/lock-permission'
        : 'context-presets/lock-io'
      wrapped.cause = error
      throw wrapped
    }
    const token = process.pid + ':' + Date.now() + ':' + Math.random().toString(36).slice(2, 10)
    for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt += 1) {
      let handle = null
      try {
        handle = await open(path, 'wx', 0o600)
      } catch (error) {
        if (error && error.code !== 'EEXIST') {
          const wrapped = new Error('state lock cannot be created')
          wrapped.code = error && (error.code === 'EACCES' || error.code === 'EPERM')
            ? 'context-presets/lock-permission'
            : 'context-presets/lock-io'
          wrapped.cause = error
          throw wrapped
        }
      }
      if (handle === null) {
        // A lock left by a process that no longer exists (for example after a
        // crash) is safe to reclaim. Verify the file text did not change
        // between read and unlink so a fresh successor lock is never removed.
        try {
          const owner = await readFile(path, 'utf8')
          const pid = Number(owner.split(':')[0])
          if (Number.isInteger(pid) && pid > 0 && !processAlive(pid)) {
            const current = await readFile(path, 'utf8')
            if (current === owner) await unlink(path)
          }
        } catch (error) { /* another writer may have released or replaced it */ }
      }
      if (handle !== null) {
        try {
          await handle.writeFile(token)
        } catch (error) {
          try { await handle.close() } catch (closeError) { /* best effort */ }
          try { await unlink(path) } catch (unlinkError) { /* best effort */ }
          const wrapped = new Error('state lock ownership write failed')
          wrapped.code = 'context-presets/lock-io'
          wrapped.cause = error
          throw wrapped
        }
        try { await handle.close() } catch (error) { /* the lock is still ours */ }
        return async () => {
          try {
            const owner = await readFile(path, 'utf8')
            if (owner !== token) {
              logFailure('state lock ownership changed; not removing another writer lock', { path })
              return
            }
            await unlink(path)
          } catch (error) {
            if (!error || error.code !== 'ENOENT') logFailure('state lock release failed', { path }, error)
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 25 + attempt * 15))
    }
    const busy = new Error('state lock is busy; refusing to write without it (if no other DSH instance is writing, remove ' + path + ' after confirming it is stale)')
    busy.code = 'context-presets/lock-busy'
    throw busy
  }

  mutate(fn) {
    const run = async () => {
      await this.ready()
      const release = await this.acquireLock()
      try {
        await this.refresh()
        if (this.futureVersion) throw new Error('state.json was written by a newer dsh-context-presets; refusing to overwrite it')
        if (this.loadFailed) throw new Error('state.json could not be read; refusing to overwrite it')
        // Mutate a detached candidate first: a failed write must leave both the
        // in-memory state and its revision exactly as they were before the call.
        const candidate = cloneState(this.state)
        const result = await fn(candidate)
        try {
          await this.persist(candidate)
        } catch (error) {
          // The caller knows the session/operation. Report once there, never
          // forward the original serialization or file-system message to RPC.
          const wrapped = new Error('state persist failed')
          wrapped.code = 'context-presets/write-io'
          wrapped.cause = error
          throw wrapped
        }
        this.state = candidate
        this.bump()
        return result
      } finally {
        await release()
      }
    }
    const task = this.chain.then(run, run)
    this.chain = task.then(() => undefined, () => undefined)
    return task
  }

  async persist(state = this.state) {
    if (this.futureVersion) throw new Error('state.json was written by a newer dsh-context-presets; refusing to overwrite it')
    if (this.loadFailed) throw new Error('state.json could not be read; refusing to overwrite it')
    const path = statePath()
    const legacy = this.legacySource
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    const text = JSON.stringify(state, null, 2) + '\n'
    const temporary = path + '.tmp-' + process.pid + '-' + Date.now()
    try {
      await writeFile(path + '.bak', await readFile(path, 'utf8'), { encoding: 'utf8', mode: 0o600 })
    } catch (error) {
      // first write: nothing to keep; any other backup error is worth a log.
      if (error && error.code !== 'ENOENT') logFailure('state backup write failed', { path: path + '.bak' }, error)
    }
    try {
      await writeFile(temporary, text, { encoding: 'utf8', mode: 0o600 })
      await rename(temporary, path)
    } catch (error) {
      try { await unlink(temporary) } catch (cleanupError) { /* temporary may not exist */ }
      throw error
    }
    if (legacy !== null) {
      this.legacySource = null
      await retireLegacyFile(legacy)
    }
    try {
      const info = await stat(path)
      this.stamp = fileStamp(path, info)
    } catch (error) {
      this.stamp = null
    }
  }

  sessionFor(sessionId) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return null
    try {
      const registry = optionalService(this.ctx, 'agents')
      const agent = registry && typeof registry.get === 'function' ? registry.get(sessionId) : null
      if (agent && agent.session) return agent.session
    } catch (error) { /* registry is optional */ }
    // The agent registry can be empty or scoped differently after a plugin
    // reload; the durable session store still exposes the header (and cwd).
    try {
      const sessions = this.ctx && typeof this.ctx.get === 'function' ? this.ctx.get('sessions') : null
      if (sessions && typeof sessions.get === 'function') {
        const session = sessions.get(sessionId)
        if (session) return session
      }
      if (sessions && typeof sessions.list === 'function') {
        const session = sessions.list().find((entry) => isObject(entry)
          && (entry.id === sessionId || (isObject(entry.header) && entry.header.id === sessionId)))
        if (session) return session
      }
    } catch (error) { /* sessions are optional */ }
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
    const registry = (() => {
      try { return this.ctx && typeof this.ctx.get === 'function' ? this.ctx.get('workspaceRegistry') : null } catch (error) { return null }
    })()
    let workspaces = null
    try {
      if (registry && typeof registry.list === 'function') workspaces = registry.list()
    } catch (error) { /* registry listing is optional */ }
    // The workspace registry indexes sessions by cwd. Trust that membership even
    // when the live agent/session lookup is unavailable (for example right after
    // a plugin reload), because it is the host's durable source of truth.
    const member = Array.isArray(workspaces) && key.length > 0
      ? workspaces.find((entry) => isObject(entry) && Array.isArray(entry.sessionIds) && entry.sessionIds.includes(key))
      : null
    const memberPath = member && typeof member.path === 'string' ? normalizeWorkspacePath(member.path) : ''
    const target = isObject(session) ? session : this.sessionFor(key)
    const header = target && isObject(target.header) ? target.header : null
    const cwd = header && typeof header.cwd === 'string' ? header.cwd.trim() : ''
    if (cwd.length === 0) {
      if (memberPath.length === 0) return null
      this.cacheWorkspacePath(key, memberPath)
      return memberPath
    }
    let path = normalizeWorkspacePath(cwd)
    let canonical = false
    if (Array.isArray(workspaces)) {
      const pathKey = workspacePathKey(cwd)
      const workspace = member
        || workspaces.find((entry) => isObject(entry) && workspacePathKey(entry.path) === pathKey)
      const known = workspace && typeof workspace.path === 'string' ? normalizeWorkspacePath(workspace.path) : ''
      if (known.length > 0) {
        path = known
        canonical = true
      }
    }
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
    if (canonical) this.cacheWorkspacePath(key, path)
    return path
  }

  /**
   * The synchronous spelling of workspacePathFor used when a request is
   * about to start (a model or agent-preset switch). It reads the cached and
   * registered paths immediately; the asynchronous path still canonicalizes
   * an unregistered cwd through resolveByPath on the next normal resolution.
   */
  workspacePathForSync(sessionId, session) {
    const key = typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : ''
    if (key.length > 0 && this.workspacePaths.has(key)) return this.workspacePaths.get(key)
    const registry = (() => {
      try { return this.ctx && typeof this.ctx.get === 'function' ? this.ctx.get('workspaceRegistry') : null } catch (error) { return null }
    })()
    let workspaces = null
    try {
      if (registry && typeof registry.list === 'function') workspaces = registry.list()
    } catch (error) { /* registry listing is optional */ }
    const member = Array.isArray(workspaces) && key.length > 0
      ? workspaces.find((entry) => isObject(entry) && Array.isArray(entry.sessionIds) && entry.sessionIds.includes(key))
      : null
    const memberPath = member && typeof member.path === 'string' ? normalizeWorkspacePath(member.path) : ''
    const target = isObject(session) ? session : this.sessionFor(key)
    const header = target && isObject(target.header) ? target.header : null
    const cwd = header && typeof header.cwd === 'string' ? header.cwd.trim() : ''
    if (cwd.length === 0) {
      if (memberPath.length === 0) return null
      this.cacheWorkspacePath(key, memberPath)
      return memberPath
    }
    let path = normalizeWorkspacePath(cwd)
    let canonical = false
    if (Array.isArray(workspaces)) {
      const pathKey = workspacePathKey(cwd)
      const workspace = member
        || workspaces.find((entry) => isObject(entry) && workspacePathKey(entry.path) === pathKey)
      const known = workspace && typeof workspace.path === 'string' ? normalizeWorkspacePath(workspace.path) : ''
      if (known.length > 0) {
        path = known
        canonical = true
      }
    }
    if (path.length === 0) return null
    if (canonical) this.cacheWorkspacePath(key, path)
    return path
  }

  cacheWorkspacePath(key, path) {
    if (typeof key !== 'string' || key.length === 0) return
    this.workspacePaths.set(key, path)
  }

  /** The first binding row matching this session, in table order. */
  bindingFor(selection, workspacePath, state = this.state) {
    const bindings = state && Array.isArray(state.bindings) ? state.bindings : []
    for (const binding of bindings) {
      if (bindingMatches(binding, selection, workspacePath) && ownProfile(state.profiles, binding.profile) !== null) return binding
    }
    return null
  }

  /**
   * Resolution order: manual override is applied by the caller, then the first
   * matching workspace/model row, then the default profile.
   */
  resolveFor(selection, workspacePath, state = this.state) {
    const binding = this.bindingFor(selection, workspacePath, state)
    if (binding && ownProfile(state.profiles, binding.profile) !== null) return binding.profile
    return state.defaultProfile
  }

  /**
   * Re-resolve every auto session after a binding table edit. Without this a
   * session pinned under the old table would keep its profile until the model
   * changes, which made new workspace bindings look inert.
   */
  async autoSessionPaths() {
    const paths = new Map()
    for (const [sessionId, entry] of Object.entries(this.state.sessions)) {
      if (!isObject(entry) || entry.mode === 'manual' || typeof entry.profile !== 'string') continue
      const live = await this.workspacePathFor(sessionId)
      const path = live || (typeof entry.workspace === 'string' && entry.workspace.length > 0 ? entry.workspace : null)
      // Without a workspace the row cannot be matched correctly (or the
      // directory is gone); leave an offline session alone instead of silently
      // dropping it to the default because a workspace row exists.
      if (path !== null) paths.set(sessionId, path)
    }
    return paths
  }

  rebindSessionsInState(state, paths = null) {
    const resolved = paths instanceof Map ? new Map(paths) : new Map()
    for (const [sessionId, entry] of Object.entries(state.sessions)) {
      if (!isObject(entry) || entry.mode === 'manual' || typeof entry.profile !== 'string') continue
      if (resolved.has(sessionId)) continue
      const live = this.workspacePathForSync(sessionId)
      const path = live || (typeof entry.workspace === 'string' && entry.workspace.length > 0 ? entry.workspace : null)
      if (path !== null) resolved.set(sessionId, path)
    }
    for (const [sessionId, path] of resolved) {
      const entry = state.sessions[sessionId]
      if (!isObject(entry) || entry.mode === 'manual' || typeof entry.profile !== 'string') continue
      const selection = typeof entry.model === 'string' && entry.model.length > 0
        ? { model: entry.model, provider: entry.provider }
        : selectionForSession(this.ctx, sessionId)
      const profileId = this.resolveFor(selection, path, state)
      if (ownProfile(state.profiles, profileId) === null) continue
      entry.profile = profileId
      entry.workspace = path
    }
  }

  async rebindAutoSessions() {
    await this.ready()
    const paths = await this.autoSessionPaths()
    if (paths.size === 0) return
    let changed = false
    for (const [sessionId, path] of paths) {
      const entry = ownSession(this.state.sessions, sessionId)
      if (entry === null) continue
      const selection = typeof entry.model === 'string' && entry.model.length > 0
        ? { model: entry.model, provider: entry.provider }
        : selectionForSession(this.ctx, sessionId)
      const profileId = this.resolveFor(selection, path)
      if (ownProfile(this.state.profiles, profileId) !== null && (entry.profile !== profileId || entry.workspace !== path)) {
        changed = true
        break
      }
    }
    if (!changed) return
    await this.mutate((state) => {
      this.rebindSessionsInState(state, paths)
    })
  }

  /** The live profile a session follows, or the profile a first send would resolve. */
  async profileFor(sessionId, selection, workspacePath) {
    await this.ready()
    const state = this.state
    const session = typeof sessionId === 'string' && sessionId.length > 0 ? ownSession(state.sessions, sessionId) : null
    if (session !== null && typeof session.profile === 'string' && ownProfile(state.profiles, session.profile) !== null) {
      return effectiveProfile(state, session.profile) || ownProfile(state.profiles, session.profile)
    }
    const currentSelection = usableSelection(selection) || storedSelection(session)
    const path = workspacePath === undefined
      ? (await this.workspacePathFor(sessionId) || (isObject(session) && typeof session.workspace === 'string' && session.workspace.length > 0 ? session.workspace : null))
      : workspacePath
    const id = this.resolveFor(currentSelection, path)
    return effectiveProfile(state, id)
      || effectiveProfile(state, state.defaultProfile)
      || ownProfile(state.profiles, state.defaultProfile)
  }

  /**
   * Resolve the profile a request about to start must use without waiting for
   * disk I/O. Model and host-preset transitions use this so tool restrictions
   * and complete prompt shadows are installed before ToolStep.capture() and
   * systemPrompt.assemble() run for the next step.
   */
  profileForSync(sessionId, selection, session) {
    const state = this.state
    if (!isObject(state)) return null
    const entry = typeof sessionId === 'string' && sessionId.length > 0 ? ownSession(state.sessions, sessionId) : null
    const currentSelection = usableSelection(selection) || storedSelection(entry)
    if (entry !== null && entry.mode === 'auto' && currentSelection) {
      const livePath = this.workspacePathForSync(sessionId, session)
      const savedPath = typeof entry.workspace === 'string' && entry.workspace.length > 0 ? entry.workspace : null
      const path = livePath || savedPath
      const modelChanged = usableSelection(selection)
        && typeof entry.model === 'string' && entry.model !== selection.model
      if (path !== null) {
        const target = this.resolveFor(currentSelection, path)
        if (target !== entry.profile || modelChanged || entry.workspace !== path) {
          const chosen = ownProfile(state.profiles, target) || ownProfile(state.profiles, state.defaultProfile)
          return chosen ? (effectiveProfile(state, chosen.id) || chosen) : null
        }
      } else if (modelChanged) {
        const target = this.resolveFor(currentSelection, null)
        const chosen = ownProfile(state.profiles, target) || ownProfile(state.profiles, state.defaultProfile)
        return chosen ? (effectiveProfile(state, chosen.id) || chosen) : null
      }
    }
    if (entry !== null && typeof entry.profile === 'string' && ownProfile(state.profiles, entry.profile) !== null) {
      return effectiveProfile(state, entry.profile) || ownProfile(state.profiles, entry.profile)
    }
    const livePath = this.workspacePathForSync(sessionId, session)
    const savedPath = isObject(entry) && typeof entry.workspace === 'string' && entry.workspace.length > 0 ? entry.workspace : null
    const id = this.resolveFor(currentSelection, livePath || savedPath)
    return effectiveProfile(state, id)
      || effectiveProfile(state, state.defaultProfile)
      || ownProfile(state.profiles, state.defaultProfile)
  }

  /** Read-only effective profile lookup by id for persistence-failure fallbacks. */
  profileForIdSync(profileId) {
    const state = this.state
    if (!isObject(state) || typeof profileId !== 'string') return null
    return effectiveProfile(state, profileId) || ownProfile(state.profiles, profileId)
  }

  /**
   * Read-only effective profile for a session, used when a persistence failure
   * (for example a busy state lock) prevents pinning. A session without a
   * recorded pin resolves through the normal binding rules; a recorded pin
   * keeps following its profile id.
   */
  profileForSessionReadonly(sessionId, selection) {
    const state = this.state
    if (!isObject(state) || typeof sessionId !== 'string' || sessionId.length === 0) return null
    const entry = ownSession(state.sessions, sessionId)
    if (entry !== null && typeof entry.profile === 'string' && ownProfile(state.profiles, entry.profile) !== null) {
      return effectiveProfile(state, entry.profile) || ownProfile(state.profiles, entry.profile)
    }
    try {
      return this.profileForSync(sessionId, selection)
    } catch (error) { /* fallback resolution is best effort */ }
    return null
  }

  /**
   * The session whose preset a child follows. Every subagent records its direct
   * parent in the header, whether the child was spawned fresh or forked from the
   * parent log. An ordinary fork does not record one, so compare the copied event
   * prefix with the live sessions. A unique unseeded match is the source;
   * anything ambiguous falls back to normal binding resolution instead of guessing.
   */
  inferForkParent(session) {
    if (!isObject(session) || !isObject(session.header)) return null
    if (session.header.origin === 'subagent') return subagentParentOf(session)
    if (session.header.isSeeded !== true) return null
    const inherited = Number(session.inheritedEventCount)
    if (!Number.isSafeInteger(inherited) || inherited <= 0) return null
    let childEvents
    try { childEvents = session.snapshotEvents(0, inherited) } catch (error) { return null }
    if (!Array.isArray(childEvents) || childEvents.length !== inherited) return null
    const childSignature = eventSignature(childEvents)
    const candidates = new Map()
    const collect = (registry) => {
      let items = []
      try { items = registry && typeof registry.list === 'function' ? registry.list() : [] } catch (error) { items = [] }
      for (const item of items) {
        const candidate = item && item.session ? item.session : item
        if (!isObject(candidate) || typeof candidate.id !== 'string' || candidate.id === session.id) continue
        candidates.set(candidate.id, candidate)
      }
    }
    collect(this.ctx && typeof this.ctx.get === 'function' ? this.ctx.get('sessions') : null)
    collect(this.ctx && typeof this.ctx.get === 'function' ? this.ctx.get('agents') : null)
    const matches = []
    for (const candidate of candidates.values()) {
      if (typeof candidate.snapshotEvents !== 'function') continue
      let events
      try { events = candidate.snapshotEvents(0, inherited) } catch (error) { continue }
      if (!Array.isArray(events) || events.length !== inherited) continue
      if (eventSignature(events) === childSignature) matches.push(candidate)
    }
    // The original source is normally unseeded; sibling forks are seeded too.
    // Prefer unseeded candidates so two forks of one source stay unambiguous.
    const unseeded = matches.filter((candidate) => !isObject(candidate.header) || candidate.header.isSeeded !== true)
    const pool = unseeded.length > 0 ? unseeded : matches
    return pool.length === 1 ? pool[0].id : null
  }

  /**
   * Copy the parent session's resolved preset to a forked child. A manual pin
   * stays manual; an auto pin keeps the model/workspace that produced it. When
   * the parent was never pinned, resolve its effective preset and store that.
   */
  async inheritSession(childSessionId, parentSessionId) {
    if (!isUsableSessionId(childSessionId) || !isUsableSessionId(parentSessionId) || parentSessionId === childSessionId) return null
    await this.ready()
    const selection = usableSelection(selectionForSession(this.ctx, parentSessionId))
    const livePath = await this.workspacePathFor(parentSessionId)
    return this.mutate((state) => {
      const parent = ownSession(state.sessions, parentSessionId)
      const parentProfile = parent !== null && typeof parent.profile === 'string' && ownProfile(state.profiles, parent.profile) !== null ? parent.profile : null
      const profileId = parentProfile || this.resolveFor(selection, livePath, state)
      if (ownProfile(state.profiles, profileId) === null) return null
      state.sessions[childSessionId] = {
        profile: profileId,
        mode: parent !== null && parent.mode === 'manual' ? 'manual' : 'auto',
        provider: parent !== null && typeof parent.provider === 'string' ? parent.provider : (selection && typeof selection.provider === 'string' ? selection.provider : null),
        model: parent !== null && typeof parent.model === 'string' ? parent.model : (selection && typeof selection.model === 'string' ? selection.model : null),
        workspace: parent !== null && typeof parent.workspace === 'string' && parent.workspace.length > 0 ? parent.workspace : (livePath || null),
        at: Date.now(),
      }
      return effectiveProfile(state, profileId) || ownProfile(state.profiles, profileId)
    })
  }

  /** Retry a pending fork/subagent inheritance only if nobody has recorded a pin yet. */
  async inheritSessionIfUnpinned(childSessionId, parentSessionId) {
    if (!isUsableSessionId(childSessionId) || !isUsableSessionId(parentSessionId) || parentSessionId === childSessionId) return null
    await this.ready()
    const selection = usableSelection(selectionForSession(this.ctx, parentSessionId))
    const livePath = await this.workspacePathFor(parentSessionId)
    return this.mutate((state) => {
      const existing = ownSession(state.sessions, childSessionId)
      if (existing !== null && typeof existing.profile === 'string' && ownProfile(state.profiles, existing.profile) !== null) {
        return effectiveProfile(state, existing.profile) || ownProfile(state.profiles, existing.profile)
      }
      const parent = ownSession(state.sessions, parentSessionId)
      const parentProfile = parent !== null && typeof parent.profile === 'string' && ownProfile(state.profiles, parent.profile) !== null ? parent.profile : null
      const profileId = parentProfile || this.resolveFor(selection, livePath, state)
      if (ownProfile(state.profiles, profileId) === null) return null
      state.sessions[childSessionId] = {
        profile: profileId,
        mode: parent !== null && parent.mode === 'manual' ? 'manual' : 'auto',
        provider: parent !== null && typeof parent.provider === 'string' ? parent.provider : (selection && typeof selection.provider === 'string' ? selection.provider : null),
        model: parent !== null && typeof parent.model === 'string' ? parent.model : (selection && typeof selection.model === 'string' ? selection.model : null),
        workspace: parent !== null && typeof parent.workspace === 'string' && parent.workspace.length > 0 ? parent.workspace : (livePath || null),
        at: Date.now(),
      }
      return effectiveProfile(state, profileId) || ownProfile(state.profiles, profileId)
    })
  }

  /**
   * The profile a step must use. An auto session follows an explicit model
   * switch immediately, so a step never runs with the preset of the model it
   * just left; the async session/event handler only keeps the UI and later steps current.
   */
  async profileForStep(sessionId, selection, session) {
    await this.ready()
    const entry = typeof sessionId === 'string' && sessionId.length > 0 ? ownSession(this.state.sessions, sessionId) : null
    const currentSelection = usableSelection(selection) || storedSelection(entry)
    const modelChanged = isObject(entry) && entry.mode === 'auto'
      && usableSelection(selection)
      && typeof entry.model === 'string' && entry.model !== selection.model
    if (isObject(entry) && entry.mode === 'auto' && currentSelection) {
      const livePath = await this.workspacePathFor(sessionId, session)
      const path = livePath || (typeof entry.workspace === 'string' && entry.workspace.length > 0 ? entry.workspace : null)
      if (path !== null) {
        const target = this.resolveFor(currentSelection, path)
        if (target !== entry.profile || modelChanged || entry.workspace !== path) return this.repin(sessionId, currentSelection, path)
      } else if (modelChanged) {
        return this.repin(sessionId, currentSelection)
      }
    }
    return this.profileFor(sessionId, currentSelection)
  }

  /** Re-resolve an auto session after an explicit model switch; manual stays fixed. */
  async repin(sessionId, selection, workspacePath) {
    await this.ready()
    if (!isUsableSessionId(sessionId)) return this.profileFor(sessionId, selection)
    const existing = ownSession(this.state.sessions, sessionId)
    if (!isObject(existing) || typeof existing.profile !== 'string') return this.profileFor(sessionId, selection)
    if (existing.mode === 'manual') return this.profileFor(sessionId, selection)
    const livePath = workspacePath === undefined ? await this.workspacePathFor(sessionId) : workspacePath
    const initialSelection = usableSelection(selection) || storedSelection(existing)
    return this.mutate((state) => {
      const current = ownSession(state.sessions, sessionId)
      if (!isObject(current) || typeof current.profile !== 'string' || current.mode === 'manual') {
        if (isObject(current) && ownProfile(state.profiles, current.profile) !== null) return effectiveProfile(state, current.profile) || ownProfile(state.profiles, current.profile)
        return effectiveProfile(state, state.defaultProfile) || ownProfile(state.profiles, state.defaultProfile)
      }
      // Offline sessions have no live agent and no workspace registry. Falling
      // back to the saved workspace keeps a model switch from silently moving
      // the session to the default profile (and erasing its workspace).
      const path = livePath || (typeof current.workspace === 'string' && current.workspace.length > 0 ? current.workspace : null)
      const currentSelection = usableSelection(selection) || storedSelection(current) || initialSelection
      const profileId = this.resolveFor(currentSelection, path, state)
      const chosen = ownProfile(state.profiles, profileId) || ownProfile(state.profiles, state.defaultProfile)
      state.sessions[sessionId] = {
        profile: chosen.id,
        mode: 'auto',
        provider: currentSelection && typeof currentSelection.provider === 'string' ? currentSelection.provider : null,
        model: currentSelection && typeof currentSelection.model === 'string' ? currentSelection.model : null,
        workspace: path || null,
        at: Date.now(),
      }
      return effectiveProfile(state, chosen.id) || chosen
    })
  }

  /** Lock one session to a profile name; edits to that profile apply on the next step. */
  async pin(sessionId, selection, session) {
    await this.ready()
    if (!isUsableSessionId(sessionId)) return this.profileFor(sessionId, selection)
    const existing = ownSession(this.state.sessions, sessionId)
    if (existing !== null && typeof existing.profile === 'string' && ownProfile(this.state.profiles, existing.profile) !== null) {
      return effectiveProfile(this.state, existing.profile) || ownProfile(this.state.profiles, existing.profile)
    }
    const pathHint = await this.workspacePathFor(sessionId, session)
    const initialSelection = usableSelection(selection) || storedSelection(existing)
    return this.mutate((state) => {
      const current = ownSession(state.sessions, sessionId)
      const path = pathHint || (isObject(current) && typeof current.workspace === 'string' && current.workspace.length > 0 ? current.workspace : null)
      const currentSelection = usableSelection(selection) || storedSelection(current) || initialSelection
      const profileId = isObject(current) && typeof current.profile === 'string' && current.profile !== 'auto' && ownProfile(state.profiles, current.profile) !== null
        ? current.profile
        : this.resolveFor(currentSelection, path, state)
      const chosen = ownProfile(state.profiles, profileId) || ownProfile(state.profiles, state.defaultProfile)
      state.sessions[sessionId] = {
        profile: chosen.id,
        mode: isObject(current) && current.mode === 'manual' ? 'manual' : 'auto',
        provider: currentSelection && typeof currentSelection.provider === 'string' ? currentSelection.provider : null,
        model: currentSelection && typeof currentSelection.model === 'string' ? currentSelection.model : null,
        workspace: path || null,
        at: Date.now(),
      }
      return effectiveProfile(state, chosen.id) || chosen
    })
  }
}

// ---------------------------------------------------------------- capture
function createCaptureStore(ctx) {
  // The newest step per session, staged by the waterfall. Only the newest is
  // kept: the panel can only show the last step, and a recent-steps history was
  // never read by any endpoint.
  const staged = new Map()
  // Candidate captures from system-prompt/assemble. A candidate replaces the
  // confirmed capture only when the step actually reaches request admission
  // (host session/event step/start); a rejected or failed step drops it.
  const pending = new Map()
  // Message rows returned by the latest pre-step decision, held until admission.
  const pendingMessages = new Map()
  // Sessions whose pre-step stepped forward without an assembled candidate
  // (for example the candidate was evicted). Post-start session appends for
  // that step must not be merged into the previous admitted capture.
  const ignoreObservation = new Set()
  // Materialized (or disk-loaded) captures, insertion order is LRU order.
  const built = new Map()
  const messagesBySession = new Map()
  // Direct session event injections observed while a pre-step decision is
  // still pending; commitStep merges them instead of dropping them with the
  // previous step's rows.
  const observedDuringStep = new Map()
  const skillsBySession = new Map()
  const skillsInflight = new Map()
  const diskCaptures = new WeakSet()
  let globalCapture = null
  let legacySource = null
  let loaded = false
  let loadPromise = null
  let scanning = false
  let scanPromise = null
  let scanGeneration = 0
  let sourcesReady = false
  let timer = null
  let inventoryTimer = null
  let rev = 0
  let stageSeq = 0
  let presetCatalog = []
  const presetRowsById = new Map()
  let presetSources = new Map()
  let globalSources = new Map()
  let presetSkillNames = new Map()

  const bump = () => { rev += 1 }
  const revision = () => rev
  const sourceKey = (channel, name) => channel + ':' + name

  const presetForAgent = (agent) => {
    const registry = ctx.get('agentPresets')
    if (!registry) return null
    try {
      if (agent && agent.ctx && typeof registry.composedPreset === 'function') {
        const id = registry.composedPreset(agent.ctx)
        if (typeof id === 'string' && id.length > 0) return id
      }
      if (agent && agent.session && typeof registry.presetForSession === 'function') {
        const id = registry.presetForSession(agent.session)
        if (typeof id === 'string' && id.length > 0) return id
      }
    } catch (error) { /* preset registry is optional */ }
    return null
  }

  const loadPresetInventory = async () => {
    const registry = ctx.get('agentPresets')
    const result = { catalog: [], rowsById: new Map(), keyToId: new Map(), idToKey: new Map(), leases: [] }
    if (!registry) return result
    try {
      let inventory = []
      if (typeof registry.compositionInventory === 'function') inventory = (await registry.compositionInventory()) || []
      else if (typeof registry.list === 'function') inventory = (await registry.list()) || []
      for (const item of inventory) {
        if (!isObject(item) || typeof item.id !== 'string' || item.id.length === 0) continue
        result.rowsById.set(item.id, item)
        if (item.broken !== undefined) continue
        result.catalog.push(item)
        if (typeof registry.acquireScope === 'function') {
          try {
            const lease = await registry.acquireScope(item.id)
            if (lease && lease.key !== undefined && lease.key !== null) {
              result.keyToId.set(lease.key, item.id)
              result.idToKey.set(item.id, lease.key)
              result.leases.push(lease)
            }
          } catch (error) { /* preset unavailable for scoped inspection */ }
        }
      }
    } catch (error) { /* preset registry is optional */ }
    return result
  }

  const releasePresetLeases = async (leases) => {
    for (const lease of leases) {
      try {
        const dispose = lease && lease[Symbol.asyncDispose]
        if (typeof dispose === 'function') await dispose.call(lease)
      } catch (error) { /* disposal is best effort */ }
    }
  }

  const setSource = (map, channel, name, origin) => {
    if (!isObject(map) || typeof name !== 'string' || name.length === 0) return
    const key = sourceKey(channel, name)
    if (!map.has(key)) map.set(key, origin)
  }

  const resolveSource = (channel, name, ownerId, sources = null) => {
    const key = sourceKey(channel, name)
    const presetMap = sources === null ? presetSources : sources.presetSources
    const globalMap = sources === null ? globalSources : sources.globalSources
    const catalog = sources === null ? presetCatalog : sources.presetCatalog
    if (typeof ownerId === 'string' && ownerId.length > 0) {
      const local = presetMap.get(ownerId)
      if (local && local.has(key)) return local.get(key)
      const global = globalMap.get(key)
      if (global !== undefined) return global
      // Before the first scan publishes the source index every map is empty;
      // defaulting host builtins/tools to the agent preset would mislabel them.
      return sourcesReady ? originOf(channel, name, ownerId) : originOf(channel, name)
    }
    // A preset layer shadows same-named host entries (for example a preset
    // persona over deployment:persona-prefix), so the catalog names the first
    // preset that owns the name before falling back to the global root source.
    for (const preset of catalog) {
      const local = presetMap.get(preset.id)
      if (local && local.has(key)) return local.get(key)
    }
    const global = globalMap.get(key)
    if (global !== undefined) return global
    return originOf(channel, name)
  }

  const presetOwnerOf = async (agent) => {
    const presetId = presetForAgent(agent)
    if (presetId === null) return null
    if (!presetRowsById.has(presetId)) {
      const registry = ctx.get('agentPresets')
      if (registry && typeof registry.compositionInventory === 'function') {
        try {
          for (const item of (await registry.compositionInventory()) || []) {
            if (isObject(item) && typeof item.id === 'string') presetRowsById.set(item.id, item)
          }
        } catch (error) { /* optional */ }
      }
    }
    const item = presetRowsById.get(presetId)
    return { presetId, rows: item && Array.isArray(item.rows) ? item.rows : [] }
  }

  const trimBuilt = () => {
    // Captures are kept for every session this process has seen; nothing is
    // evicted just to satisfy a fixed cache size.
  }

  const skillsKey = (agent, sessionId, token) => {
    const cwd = agent && agent.session && agent.session.header ? agent.session.header.cwd : null
    return [sessionId, presetForAgent(agent) || '', typeof cwd === 'string' ? cwd : '', token === undefined ? '' : String(token)].join('\u0000')
  }

  const forgetSkills = (sessionId) => {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return
    const prefix = sessionId + '\u0000'
    for (const key of [...skillsBySession.keys()]) {
      if (key === sessionId || key.startsWith(prefix)) skillsBySession.delete(key)
    }
    for (const key of [...skillsInflight.keys()]) {
      if (key === sessionId || key.startsWith(prefix)) skillsInflight.delete(key)
    }
  }

  const load = async () => {
    if (loaded) return
    if (loadPromise !== null) return loadPromise
    loadPromise = (async () => {
      try {
        const generation = scanGeneration
        const found = await readStorageFileInfo(catalogPath(), legacyCatalogPath())
        if (found === null) return
        const raw = JSON.parse(found.text)
        if (!isObject(raw) || raw.version !== CATALOG_VERSION || !isObject(raw.sessions)) return
        // A rescan that completed while the disk read was pending is newer than
        // this document; never overwrite its published captures with old disk
        // data. For the same generation keep any capture materialized meanwhile.
        if (scanGeneration !== generation) return
        for (const [sessionId, capture] of Object.entries(raw.sessions)) {
          if (typeof sessionId !== 'string' || sessionId.length === 0) continue
          const normalized = normalizeCapture(capture)
          if (normalized === null) continue
          if (built.has(sessionId)) continue
          diskCaptures.add(normalized)
          built.set(sessionId, normalized)
          trimBuilt()
        }
        if (globalCapture === null) {
          globalCapture = normalizeCapture(raw.global)
          if (globalCapture !== null) diskCaptures.add(globalCapture)
        }
        bump()
        // Rewrite only once: an older compact document, or one still living under
        // the legacy path, needs the current location/format. A pretty catalog
        // already at the primary path must not be rewritten on every startup.
        const pretty = found.text.startsWith('{\n  "version": 1,\n') && found.text.endsWith('\n')
        if (built.size > 0 || globalCapture !== null) {
          if (found.info) legacySource = { path: found.path, info: found.info, text: found.text }
          if (!pretty || legacySource !== null) schedulePersist()
        }
      } catch (error) {
        // A missing file, malformed JSON or a version mismatch is the documented
        // "start without persisted captures" fallback; other I/O failures are not.
        if (error instanceof SyntaxError) return // Never forward JSON excerpts to the I/O logger.
        if (error && typeof error.code === 'string' && error.code !== 'ENOENT') {
          logFailure('catalog read failed; starting without persisted captures', { path: catalogPath(), legacy: legacyCatalogPath() }, error)
        }
      } finally {
        loaded = true
      }
    })()
    const pending = loadPromise
    // Clear the in-flight handle only after completion so a later retry is
    // possible if the read failed; successful loads short-circuit on `loaded`.
    pending.then(() => { if (loadPromise === pending) loadPromise = null }, () => { if (loadPromise === pending) loadPromise = null })
    return pending
  }

  const hostInfo = (session) => {
    const info = { system: null, tools: null, messages: null, window: null }
    try {
      const projections = ctx.get('sessionProjections')
      if (session && projections && typeof projections.getProjections === 'function') {
        const cut = projections.getProjections(session, ['contextBreakdown'])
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
  const skillSummaries = async (agent, sessionId, token) => {
    const key = skillsKey(agent, sessionId, token)
    const cached = skillsBySession.get(key)
    if (cached && Date.now() - cached.at < SKILLS_TTL_MS) return cached.list
    const inflight = skillsInflight.get(key)
    if (inflight !== undefined) return inflight
    const request = (async () => {
      const service = ctx.get('skills')
      const options = { scope: agent }
      const cwd = agent && agent.session && agent.session.header ? agent.session.header.cwd : null
      if (typeof cwd === 'string' && cwd.length > 0) options.cwd = cwd
      let list = []
      if (service && typeof service.list === 'function') {
        try { list = (await service.list(options)) || [] } catch (error) { list = [] }
      }
      skillsBySession.set(key, { at: Date.now(), list })
      return list
    })()
    skillsInflight.set(key, request)
    const done = () => { if (skillsInflight.get(key) === request) skillsInflight.delete(key) }
    request.then(done, done)
    return request
  }

  const rowOf = (source, channel, appliedByName, variables, ownerId, channelConfig) => {
    const name = String(source && source.name ? source.name : '')
    const sourceText = interpolate(source && typeof source.text === 'string' ? source.text : '', variables)
    const applied = appliedByName.get(name)
    const appliedText = applied !== undefined
      ? (applied.interpolate === false
        ? (typeof applied.text === 'string' ? applied.text : '')
        : interpolate(typeof applied.text === 'string' ? applied.text : '', variables))
      : sourceText
    const on = applied !== undefined && (channelAllows(channelConfig, name) || appliedText.length > 0)
    const effective = on ? appliedText : sourceText
    const origin = resolveSource(channel, name, ownerId)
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
      overridden: on && applied !== undefined && applied.text !== source.text,
      text: clampText(effective),
      source: clampText(sourceText),
    }
  }

  const build = (entry, skillList) => {
    const { profile, pristine, applied, session } = entry
    const variables = isObject(applied.variables) ? applied.variables : {}
    // Prefer the preset recorded with the step. A later agent-preset switch
    // must not re-attribute an already assembled step to the new preset.
    const ownerId = (typeof entry.presetId === 'string' && entry.presetId.length > 0)
      ? entry.presetId
      : presetForAgent(entry.agent)
    // The executor, not the preset, decides whether tool schemas are sent: read
    // the pristine assembly so disabling tools:sdk no longer reclassifies a PTC
    // session as native and re-counts every tool schema it does not send.
    const ptc = (pristine.sections || []).some((section) => section && section.name === 'tools:sdk')
    const appliedSections = new Map((applied.sections || []).map((section) => [section.name, section]))
    const appliedContexts = new Map((applied.contexts || []).map((context) => [context.name, context]))
    const appliedComplete = (applied.sections || []).find((section) => isObject(section) && section.complete === true) || null
    const pristineSections = (pristine.sections || []).filter(isObject)
    // A complete prompt section suppresses every other section in the host;
    // list only that effective section in the session capture.
    const sectionSources = appliedComplete === null ? pristineSections : pristineSections.filter((section) => section.name === appliedComplete.name)
    const sections = sectionSources.map((section) => rowOf(section, 'sections', appliedSections, variables, ownerId, profile.sections))
    // A complete section shadow carries the edited text in the assembly
    // already, so restore the original source and rewrite flag here.
    for (const row of sections) {
      if (!(entry.sectionOriginals instanceof Map) || !entry.sectionOriginals.has(row.name)) continue
      const original = interpolate(entry.sectionOriginals.get(row.name), variables)
      row.source = clampText(original)
      if (row.on && row.text !== row.source) row.overridden = true
    }
    const contexts = (pristine.contexts || []).filter(isObject).map((context) => rowOf(context, 'contexts', appliedContexts, variables, ownerId, profile.contexts))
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
      const text = section.interpolate === false
        ? (typeof section.text === 'string' ? section.text : '')
        : interpolate(typeof section.text === 'string' ? section.text : '', variables)
      const origin = resolveSource('sections', section.name, ownerId)
      sections.push({ name: section.name, channel: 'sections', group: groupOf('sections', section.name), origin: origin.origin, provider: origin.provider, chars: text.length, on: true, present: true, blocked: false, overridden: true, text: clampText(text), source: '' })
    }
    const toolMap = new Map()
    const stepDefinitions = Array.isArray(entry.toolDefinitions) ? entry.toolDefinitions : null
    for (const tool of listToolSchemas(ctx.tools, undefined)) toolMap.set(tool.name, tool)
    // The agent view decides whether a row is actually present. Inspect the
    // registered definitions rather than the step's selection: a capture is
    // materialized after the step, when that selection may already be closed.
    const scopedTools = listToolSchemas(ctx.tools, entry.scope)
    // A tool added to an included registry after the profile was applied must
    // still count as present; keep the earlier snapshot as a fallback for
    // preset-scoped entries that are no longer registered.
    const visibleTools = new Set()
    for (const tool of stepDefinitions || []) visibleTools.add(String(tool && tool.name ? tool.name : ''))
    for (const tool of scopedTools) visibleTools.add(String(tool && tool.name ? tool.name : ''))
    for (const tool of scopedTools) toolMap.set(tool.name, tool)
    // Preset-scoped tools may no longer be registered when the capture is
    // materialized; the step-time definitions keep the row and its text.
    for (const tool of stepDefinitions || []) {
      if (tool && typeof tool.name === 'string' && !toolMap.has(tool.name)) toolMap.set(tool.name, tool)
    }
    // A PTC SDK binding can be registered for this step and disappear before
    // the capture is materialized. Its step-time definition snapshot (and a
    // minimal synthesized row as last resort) keeps it visible in the capture.
    const sdkNames = !ptc
      ? null
      : entry.sdkSnapshotTaken === true
        ? (entry.sdkNames instanceof Set ? entry.sdkNames : null)
        : visibleServiceToolNames(ctx.tools, entry.scope)
    if (sdkNames instanceof Set) {
      for (const definition of Array.isArray(entry.sdkDefinitions) ? entry.sdkDefinitions : []) {
        const name = String(isObject(definition) && definition.name ? definition.name : '')
        if (name.length === 0 || name === 'run_code' || !sdkNames.has(name)) continue
        // A same-name binding may have been replaced after the step; the
        // step-time definition is what the program actually saw.
        toolMap.set(name, definition)
      }
      for (const rawName of sdkNames) {
        const name = String(rawName || '')
        if (name.length === 0 || toolMap.has(name)) continue
        toolMap.set(name, { name, description: '', parameters: { type: 'object' } })
      }
    }
    const tools = []
    // The step's admitted set is what the model could actually call; without it
    // (diagnostic assemblies) every visible tool counts as included.
    const admitted = entry.admitted instanceof Set ? entry.admitted : null
    for (const tool of toolMap.values()) {
      const name = String(tool && tool.name ? tool.name : '')
      const text = JSON.stringify(tool)
      const origin = resolveSource('tools', name, ownerId)
      const isDenied = entry.denied instanceof Set && entry.denied.has(name)
      // present = registered for this agent; on = actually included this step.
      // A global-only or conditionally unavailable tool is present=false or
      // admitted=false, which the session view reports as "not included"
      // instead of a failed toggle.
      const present = visibleTools.has(name) || isDenied || (ptc && sdkNames !== null && sdkNames.has(name))
      let on = false
      let blocked = false
      let ineffective = false
      let sent = false
      let sdk = false
      if (!ptc) {
        const schemaVisible = admitted === null ? null : admitted.has(name)
        ineffective = isDenied && schemaVisible === true
        blocked = isDenied && !ineffective
        on = present && !blocked && (admitted === null || admitted.has(name))
        sent = true
      } else if (name === 'run_code') {
        const admittedDirect = admitted === null ? present : admitted.has(name)
        ineffective = isDenied && admittedDirect
        blocked = isDenied && !admittedDirect
        on = present && admittedDirect && !blocked
        sent = admittedDirect
      } else {
        const authoritative = sdkNames !== null
        const fallbackDeclared = admitted !== null && [...admitted].some((item) => item !== 'run_code')
        const inSdk = authoritative
          ? sdkNames.has(name)
          : fallbackDeclared
            ? (admitted.has(name) && !isDenied)
            : (visibleTools.has(name) && !isDenied)
        const declaredDirect = admitted !== null && admitted.has(name)
        sent = declaredDirect
        sdk = inSdk && !declaredDirect
        ineffective = isDenied && (declaredDirect || sdk)
        blocked = isDenied && !ineffective
        on = (declaredDirect || sdk) && !blocked
      }
      tools.push({ name, channel: 'tools', group: groupOf('tools', name), origin: origin.origin, provider: origin.provider, chars: text.length, on, present, blocked, sdk, sent, ineffective, overridden: false, text: clampText(text), source: clampText(text) })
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
      const owned = ownerId !== null && presetSkillNames.get(ownerId) !== undefined && presetSkillNames.get(ownerId).has(name)
      const provider = real ? real.provider : (skill.provider || 'skill catalog')
      const origin = owned
        ? { origin: 'preset', provider: ownerId }
        : (real && real.origin === 'preset' ? { origin: 'preset', provider: real.provider } : { origin: 'skill', provider })
      return { name, channel: 'skills', group: 'skills', origin: origin.origin, provider: origin.provider, chars: real ? real.chars : text.length, on, present: true, blocked: !on, overridden: false, text: clampText(text), source: clampText(real ? real.source : text) }
    })
    const messages = (entry.messages || []).map((row) => {
      if (!isObject(row)) return row
      const on = row.on !== false
      return {
        ...row,
        present: true,
        on,
        blocked: row.blocked === true || !on,
        suppressible: row.suppressible !== false,
      }
    })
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
    let resolveDeferred
    let rejectDeferred
    const deferred = new Promise((resolve, reject) => {
      resolveDeferred = resolve
      rejectDeferred = reject
    })
    entry.building = deferred
    const run = async () => {
      let current = entry
      let skillList = await skillSummaries(current.agent, sessionId, current.seq)
      // A newer admitted step may land while skills.list() is awaited. Never
      // publish this stale capture over the newer stage; rebuild against the
      // current staged entry instead.
      while (true) {
        const latest = staged.get(sessionId)
        if (latest !== current) {
          if (current.building === deferred) current.building = null
          if (!latest) return built.get(sessionId) || null
          if (latest.capture !== null) return latest.capture
          if (latest.building !== null && latest.building !== deferred) return latest.building
          current = latest
          current.building = deferred
          skillList = await skillSummaries(current.agent, sessionId, current.seq)
          continue
        }
        if (current.capture !== null) return current.capture
        const capture = build(current, skillList)
        current.capture = capture
        if (current.building === deferred) current.building = null
        built.delete(sessionId)
        built.set(sessionId, capture)
        trimBuilt()
        bump()
        schedulePersist()
        return capture
      }
    }
    run().then(resolveDeferred, (error) => {
      for (const candidate of [entry, staged.get(sessionId)]) {
        if (candidate && candidate.building === deferred) candidate.building = null
      }
      rejectDeferred(error)
    })
    return deferred
  }

  const readSessionCapture = async (sessionId) => {
    const sessionCapture = typeof sessionId === 'string' && sessionId.length > 0 ? await materialize(sessionId) : null
    if (sessionCapture !== null) return sessionCapture
    if (globalCapture !== null) return globalCapture
    const newest = Array.from(built.values()).pop()
    return newest || null
  }

  const catalogText = (ids) => {
    const sessions = Object.create(null)
    for (const id of ids) {
      const capture = built.get(id)
      if (!capture) continue
      sessions[id] = capture
    }
    return JSON.stringify({ version: CATALOG_VERSION, at: Date.now(), sessions, global: globalCapture, truncated: false }, null, 2) + '\n'
  }

  const boundedCatalog = () => {
    return catalogText(Array.from(built.keys()))
  }

  const persistNow = async () => {
    if (built.size === 0 && globalCapture === null) return
    let temporary = null
    try {
      const path = catalogPath()
      const legacy = legacySource
      const text = boundedCatalog()
      if (text === null) return
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      temporary = path + '.tmp-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
      await writeFile(temporary, text, { encoding: 'utf8', mode: 0o600 })
      await rename(temporary, path)
      temporary = null
      if (legacy !== null && legacy === legacySource) {
        legacySource = null
        await retireLegacyFile(legacy)
      }
    } catch (error) {
      if (temporary !== null) {
        try { await unlink(temporary) } catch (cleanupError) { /* already gone */ }
      }
      logFailure('catalog persist failed', { path: catalogPath() }, error)
    }
  }

  const schedulePersist = () => {
    if (timer !== null) return
    timer = setTimeout(() => { timer = null; void persistNow() }, persistDebounceMs())
  }

  const rescan = async () => {
    if (scanPromise !== null) return scanPromise
    scanning = true
    let presetLeases = []
    const promise = (async () => {
      try {
        await load()
      // The entries page must show every entry DSH knows about, not only the
      // global diagnostic scope. Assemble the global layer and every live
      // agent scope, then union tools and skills across those scopes. This is
      // what brings agent-scoped sections (file references, tool guidance),
      // plugin/MCP registrations, and workspace-specific skills into one
      // catalog. Agent-preset layers are attributed to their preset identity.
      const sectionMap = new Map()
      const contextMap = new Map()
      const toolMap = new Map()
      const skillMap = new Map()
      let riskContexts = new Set()
      try { riskContexts = requiredContextNames(ctx, undefined) } catch (error) { riskContexts = new Set() }

      const presetInfo = await loadPresetInventory()
      presetLeases = presetInfo.leases
      const nextGlobalSources = new Map()
      const nextPresetSources = new Map()
      const nextPresetSkillNames = new Map()
      const scanSources = { presetSources: nextPresetSources, globalSources: nextGlobalSources, presetCatalog: presetInfo.catalog }
      for (const preset of presetInfo.catalog) nextPresetSources.set(preset.id, new Map())

      let liveAgents = []
      try {
        const service = ctx.get('agents')
        if (service && typeof service.list === 'function') liveAgents = service.list() || []
      } catch (error) { liveAgents = [] }
      const agentPresetById = new Map()
      for (const agent of liveAgents) {
        if (!isObject(agent)) continue
        const presetId = presetForAgent(agent)
        if (presetId !== null) {
          agentPresetById.set(agent, presetId)
          if (agent.ctx !== undefined) agentPresetById.set(agent.ctx, presetId)
        }
      }
      const ownerOfScope = (scope) => {
        if (presetInfo.keyToId.has(scope)) return { presetId: presetInfo.keyToId.get(scope), presetScope: true }
        if (agentPresetById.has(scope)) return { presetId: agentPresetById.get(scope), presetScope: false }
        return null
      }
      const addSource = (target, channel, name, ownerId, skipExisting) => {
        if (!isObject(target) || typeof name !== 'string' || name.length === 0) return
        const key = sourceKey(channel, name)
        if (skipExisting && (nextGlobalSources.has(key) || target.has(key))) return
        setSource(target, channel, name, ownerId ? { origin: 'preset', provider: ownerId } : originOf(channel, name))
      }
      // Build the source index before merging rows: attribution must not
      // depend on which assembly or layer iteration carried a name first.
      try {
        const layerSet = ctx.systemPrompt && ctx.systemPrompt.layers
        if (isObject(layerSet)) {
          const collectPrompt = (layer, target, ownerId, skipExisting) => {
            if (!isObject(layer) || !isObject(target)) return
            try {
              for (const section of layerSectionDefinitions(layer)) {
                addSource(target, 'sections', String(section && section.name ? section.name : ''), ownerId, skipExisting)
              }
            } catch (error) { /* layer is optional */ }
            try {
              for (const entry of layer.contexts && typeof layer.contexts.values === 'function' ? layer.contexts.values() : []) {
                if (isObject(entry) && entry[SHADOW_MARK] === true) continue
                addSource(target, 'contexts', String(entry && entry.name ? entry.name : ''), ownerId, skipExisting)
              }
            } catch (error) { /* layer is optional */ }
          }
          collectPrompt(layerSet.global, nextGlobalSources, null, false)
          if (layerSet.scoped && typeof layerSet.scoped.entries === 'function') {
            for (const [scope, layer] of layerSet.scoped.entries()) {
              const owner = ownerOfScope(scope)
              if (owner === null) { collectPrompt(layer, nextGlobalSources, null, true); continue }
              const target = nextPresetSources.get(owner.presetId)
              collectPrompt(layer, target, owner.presetId, !owner.presetScope)
            }
          }
        }
      } catch (error) { /* prompt layers are optional */ }
      try {
        const layerSet = ctx.tools && ctx.tools.layers
        if (isObject(layerSet)) {
          const collectTools = (layer, target, ownerId, skipExisting) => {
            if (!isObject(layer) || !isObject(target)) return
            if (isObject(layer.tools) && typeof layer.tools.entries === 'function') {
              try {
                for (const [name] of layer.tools.entries()) addSource(target, 'tools', name, ownerId, skipExisting)
              } catch (error) { /* layer is optional */ }
            }
            for (const definition of includedToolDefinitions(layer, undefined)) {
              if (isObject(definition) && typeof definition.name === 'string') addSource(target, 'tools', definition.name, ownerId, skipExisting)
            }
          }
          collectTools(layerSet.global, nextGlobalSources, null, false)
          if (layerSet.scoped && typeof layerSet.scoped.entries === 'function') {
            for (const [scope, layer] of layerSet.scoped.entries()) {
              const owner = ownerOfScope(scope)
              if (owner === null) { collectTools(layer, nextGlobalSources, null, true); continue }
              const target = nextPresetSources.get(owner.presetId)
              collectTools(layer, target, owner.presetId, !owner.presetScope)
            }
          }
        }
      } catch (error) { /* tool layers are optional */ }

      const put = (map, row) => {
        const previous = map.get(row.name)
        if (previous === undefined || row.chars > 0) map.set(row.name, row)
      }
      const sectionRow = (section, variables, scope, ownerId) => {
        const name = String(section && section.name ? section.name : '')
        let raw = section && section.text
        if (typeof raw === 'function') { try { raw = raw(scope === undefined ? {} : { scope }) } catch (error) { raw = '' } }
        const text = interpolate(typeof raw === 'string' ? raw : '', variables)
        const origin = resolveSource('sections', name, ownerId, scanSources)
        return { name, channel: 'sections', group: groupOf('sections', name), origin: origin.origin, provider: origin.provider, chars: text.length, on: true, overridden: false, text: clampText(text), source: clampText(text) }
      }
      const contextRow = (entry, variables, scope, ownerId) => {
        const name = String(entry && entry.name ? entry.name : '')
        let raw = entry && entry.text
        if (typeof raw === 'function') { try { raw = raw(scope === undefined ? {} : { scope }) } catch (error) { raw = '' } }
        const text = interpolate(typeof raw === 'string' ? raw : '', variables)
        const origin = resolveSource('contexts', name, ownerId, scanSources)
        return { name, channel: 'contexts', group: groupOf('contexts', name), origin: origin.origin, provider: origin.provider, chars: text.length, on: true, overridden: false, risk: riskContexts.has(name) || RISK_CONTEXTS.has(name), text: clampText(text), source: clampText(text) }
      }
      const toolRow = (tool, ownerId) => {
        const name = String(tool && tool.name ? tool.name : '')
        const text = JSON.stringify(tool)
        const origin = resolveSource('tools', name, ownerId, scanSources)
        return { name, channel: 'tools', group: groupOf('tools', name), origin: origin.origin, provider: origin.provider, chars: text.length, on: true, overridden: false, sent: true, text: clampText(text), source: clampText(text) }
      }
      const skillRow = (skill, placeholder, ownerId) => {
        const name = String(skill && skill.name ? skill.name : '')
        const text = placeholder === true ? name : name + (skill && skill.description ? ' — ' + skill.description : '')
        let effectiveOwner = ownerId
        if (!effectiveOwner && placeholder !== true) {
          for (const preset of presetInfo.catalog) {
            const owned = nextPresetSkillNames.get(preset.id)
            if (owned !== undefined && owned.has(name)) { effectiveOwner = preset.id; break }
          }
        }
        const origin = originOf('skills', name, effectiveOwner)
        const provider = origin.origin === 'preset' ? origin.provider : (skill && skill.provider ? skill.provider : 'skill catalog')
        return { name, channel: 'skills', group: 'skills', origin: origin.origin, provider, chars: text.length, on: true, overridden: false, text: clampText(text), source: clampText(text) }
      }
      const scopeShadowKeys = (scope) => {
        const keys = new Set()
        try {
          const systemPrompt = ctx.systemPrompt
          if (!isObject(systemPrompt)) return keys
          const layers = systemPrompt.layers
          const inspectSections = (layer) => {
            const sections = isObject(layer) ? layer.sections : null
            if (!isObject(sections) || typeof sections.values !== 'function') return
            try {
              for (const registrations of sections.values()) {
                if (!Array.isArray(registrations)) continue
                for (const registration of registrations) {
                  const definition = isObject(registration) && isObject(registration.definition) ? registration.definition : null
                  if (definition && definition[SHADOW_MARK] === true && typeof definition.name === 'string') {
                    keys.add('sections:' + definition.name)
                  }
                }
              }
            } catch (error) { /* layer is optional */ }
          }
          if (scope === undefined) return keys
          if (typeof layers.chainLayers === 'function') {
            for (const layer of layers.chainLayers(scope) || []) inspectSections(layer)
          } else if (isObject(layers.scoped) && typeof layers.scoped.get === 'function') {
            inspectSections(layers.scoped.get(scope))
          }
          if (isObject(layers) && typeof layers.merge === 'function') {
            const contexts = layers.merge(scope, (layer) => layer.contexts)
            if (contexts && typeof contexts.entries === 'function') {
              for (const [name, entry] of contexts) {
                if (isObject(entry) && entry[SHADOW_MARK] === true) keys.add('contexts:' + name)
              }
            }
          }
        } catch (error) { /* layer inspection is optional */ }
        return keys
      }
      const mergeAssembly = (assembly, ownerId, scope) => {
        if (!isObject(assembly)) return
        const variables = isObject(assembly.variables) ? assembly.variables : {}
        const shadows = scopeShadowKeys(scope)
        for (const section of assembly.sections || []) {
          if (!isObject(section) || typeof section.name !== 'string') continue
          if (shadows.has('sections:' + section.name)) continue
          put(sectionMap, sectionRow(section, variables, undefined, ownerId))
        }
        for (const entry of assembly.contexts || []) {
          if (!isObject(entry) || typeof entry.name !== 'string') continue
          if (shadows.has('contexts:' + entry.name)) continue
          put(contextMap, contextRow(entry, variables, undefined, ownerId))
        }
        for (const tool of assembly.tools || []) {
          if (!isObject(tool) || typeof tool.name !== 'string') continue
          put(toolMap, toolRow(tool, ownerId))
        }
      }
      const mergeSkills = async (options, ownerId) => {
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
            const owned = typeof ownerId === 'string' && nextPresetSkillNames.get(ownerId) !== undefined && nextPresetSkillNames.get(ownerId).has(skill.name)
            put(skillMap, skillRow(skill, false, owned ? ownerId : undefined))
          }
        } catch (error) { /* skills are optional */ }
      }
      const mergeTools = (scope, ownerId) => {
        try {
          const list = listToolSchemas(ctx.tools, scope)
          for (const tool of list || []) if (isObject(tool) && typeof tool.name === 'string') put(toolMap, toolRow(tool, ownerId))
        } catch (error) { /* tool schemas are optional */ }
      }
      // Registered layers include dormant agent scopes (a preset mount that is
      // not currently live), so the catalog does not depend on opening a
      // session first. This is also where plugin- and MCP-scoped prompt
      // sections/contexts that are not in the global assembly come from.
      const mergePromptLayer = (layer, scope, ownerId) => {
        if (!isObject(layer)) return
        try {
          for (const section of layerSectionDefinitions(layer)) {
            if (!isObject(section) || typeof section.name !== 'string') continue
            put(sectionMap, sectionRow(section, {}, scope, ownerId))
          }
        } catch (error) { /* layer is optional */ }
        try {
          for (const entry of layer.contexts && typeof layer.contexts.values === 'function' ? layer.contexts.values() : []) {
            if (!isObject(entry) || typeof entry.name !== 'string' || entry[SHADOW_MARK] === true) continue
            put(contextMap, contextRow(entry, {}, scope, ownerId))
          }
        } catch (error) { /* layer is optional */ }
      }
      const mergeToolLayer = (layer, ownerId) => {
        if (!isObject(layer)) return
        if (isObject(layer.tools)) {
          try {
            for (const [name, definition] of layer.tools.entries()) {
              if (!isObject(definition)) continue
              const schema = modelToolSchema({ ...definition, name: definition.name || name })
              if (schema !== null) put(toolMap, toolRow(schema, ownerId))
            }
          } catch (error) { /* layer is optional */ }
        }
        for (const definition of includedToolDefinitions(layer, undefined)) {
          const schema = modelToolSchema(definition)
          if (schema !== null) put(toolMap, toolRow(schema, ownerId))
        }
      }

      // Global layer first; later non-empty scoped rows win the same name.
      try { mergeAssembly(await ctx.systemPrompt.assemble({}), null, undefined) } catch (error) { /* global assembly is optional */ }
      mergeTools(undefined, null)
      await mergeSkills({}, null)
      const baseSkillNames = new Set(skillMap.keys())
      for (const preset of presetInfo.catalog) {
        const key = presetInfo.idToKey.get(preset.id)
        const owned = new Set()
        if (key !== undefined) {
          let list = []
          try {
            const service = ctx.get('skills')
            if (service && typeof service.list === 'function') list = (await service.list({ scope: key })) || []
          } catch (error) { /* skills are optional */ }
          for (const skill of list) {
            if (!isObject(skill) || typeof skill.name !== 'string') continue
            if (baseSkillNames.has(skill.name)) continue
            owned.add(skill.name)
            put(skillMap, skillRow(skill, false, preset.id))
          }
        }
        nextPresetSkillNames.set(preset.id, owned)
      }

      const cwds = new Set()
      for (const agent of liveAgents) {
        const ownerId = agentPresetById.get(agent) || null
        try { mergeAssembly(await ctx.systemPrompt.assemble({ scope: agent }), ownerId, agent) } catch (error) { /* one scope may fail */ }
        mergeTools(agent, ownerId)
        const header = agent && agent.session && agent.session.header ? agent.session.header : null
        const cwd = header && typeof header.cwd === 'string' ? header.cwd : undefined
        if (cwd !== undefined) cwds.add(cwd)
        await mergeSkills(cwd === undefined ? { scope: agent } : { scope: agent, cwd }, ownerId)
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
      for (const cwd of cwds) await mergeSkills({ cwd }, null)
      try {
        const layers = ctx.systemPrompt && ctx.systemPrompt.layers
        if (isObject(layers)) {
          mergePromptLayer(layers.global, undefined, null)
          if (layers.scoped && typeof layers.scoped.entries === 'function') {
            for (const [scope, layer] of layers.scoped.entries()) {
              const owner = ownerOfScope(scope)
              mergePromptLayer(layer, scope, owner ? owner.presetId : null)
            }
          }
        }
      } catch (error) { /* prompt layers are optional */ }
      try {
        const layers = ctx.tools && ctx.tools.layers
        if (isObject(layers)) {
          mergeToolLayer(layers.global, null)
          if (layers.scoped && typeof layers.scoped.entries === 'function') {
            for (const [scope, layer] of layers.scoped.entries()) {
              const owner = ownerOfScope(scope)
              mergeToolLayer(layer, owner ? owner.presetId : null)
            }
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
          // The global catalog is an inventory, not a transcript. Keep the kind
          // and size so the row is visible, but never another session's body.
          messages.push({ ...row, channel: 'messages', text: '', source: '' })
        }
      }
      // Advertise every injection kind this installation can produce, even
      // before a live step captures it: preset-declared modules first, then the
      // host-plane core kinds. A live capture later replaces the placeholder
      // with the real size and origin.
      const placeholder = (name, origin, provider) => ({
        name, channel: 'messages', group: name, origin, provider,
        chars: 0, on: true, blocked: false, suppressible: SUPPRESSIBLE_MESSAGE_KINDS.has(name),
        overridden: false, text: '', source: '', step: null, at: Date.now(),
      })
      for (const preset of presetInfo.catalog) {
        for (const row of Array.isArray(preset.rows) ? preset.rows : []) {
          if (!isObject(row) || row.enabled === false) continue
          const kinds = PRESET_MODULE_MESSAGES.get(moduleStem(row.moduleName))
          if (!kinds) continue
          for (const kind of kinds) {
            if (messageNames.has(kind)) continue
            messageNames.add(kind)
            messages.push(placeholder(kind, 'preset', preset.id))
          }
        }
      }
      for (const kind of HOST_MESSAGE_KINDS) {
        if (messageNames.has(kind)) continue
        messageNames.add(kind)
        messages.push(placeholder(kind, 'message', kind))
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
      // Publish the finished source index in one synchronous step so a
      // concurrent capture build never observes a half-built index.
      globalSources = nextGlobalSources
      presetSources = nextPresetSources
      presetSkillNames = nextPresetSkillNames
      presetCatalog = presetInfo.catalog
      presetRowsById.clear()
      for (const [id, item] of presetInfo.rowsById) presetRowsById.set(id, item)
      sourcesReady = true
      scanGeneration += 1
      // A scan carries no session and no profile, so it must not replace a
      // session capture; it only feeds clients that have no session.
      globalCapture = capture
      bump()
      schedulePersist()
      return capture
      } finally {
        await releasePresetLeases(presetLeases)
        scanning = false
        if (scanPromise === promise) scanPromise = null
      }
    })()
    scanPromise = promise
    return promise
  }

  const scheduleInventoryFor = (rows) => {
    // A new injection kind should show up in the global entries page without
    // waiting for the panel's 30s TTL. Coalesce bursts into one scan.
    if (inventoryTimer !== null || rows.length === 0) return
    const known = new Set((globalCapture && Array.isArray(globalCapture.messages) ? globalCapture.messages : []).map((row) => row && row.name))
    if (rows.some((row) => isObject(row) && !known.has(row.name))) {
      inventoryTimer = setTimeout(() => {
        inventoryTimer = null
        void rescan().catch((error) => logFailure('inventory refresh failed', {}, error))
      }, 1200)
    }
  }

  return {
    /** Stage one assembled step. Cheap: no measurement, no stringify, no I/O. */
    stage(context, sessionId, profile, pristine, applied, denied, contextOriginals, toolDefinitions, sectionOriginals) {
      const agent = context.agent
      const admitted = admittedToolNames(context)
      const ptc = (pristine.sections || []).some((section) => isObject(section) && section.name === 'tools:sdk')
      // PTC bindings are pinned by the step's ToolStep. Snapshot the visible
      // SDK names now, while that step is current; materializing later (after
      // another preset or model switch) must not rewrite this capture.
      const pinnedSdkSchemas = ptc ? pinnedPtcStepDefinitions(ctx.tools, context.scope, context.toolStep) : null
      const liveSdkSchemas = pinnedSdkSchemas instanceof Map
        ? pinnedSdkSchemas
        : (ptc ? visibleServiceToolDefinitions(ctx.tools, context.scope) : null)
      const liveSdkNames = liveSdkSchemas instanceof Map
        ? new Set(liveSdkSchemas.keys())
        : (ptc ? visibleServiceToolNames(ctx.tools, context.scope) : null)
      // An explicit empty declarations array admits no tool at all, including
      // the PTC program entry, so no SDK binding is reachable for that step.
      const emptyAdmission = ptc && admitted instanceof Set && admitted.size === 0
      const sdkNames = emptyAdmission
        ? new Set()
        : (liveSdkNames instanceof Set ? new Set(liveSdkNames) : null)
      const sdkDefinitions = emptyAdmission
        ? []
        : (liveSdkSchemas instanceof Map ? Array.from(liveSdkSchemas.values()) : null)
      const sdkSnapshotTaken = ptc
      pending.delete(sessionId)
      pending.set(sessionId, {
        seq: ++stageSeq,
        sessionId,
        agent,
        session: agent && agent.session ? agent.session : null,
        scope: context.scope,
        admitted,
        sdkNames,
        sdkDefinitions,
        sdkSnapshotTaken,
        profile,
        pristine,
        applied,
        denied: denied instanceof Set ? new Set(denied) : null,
        contextOriginals: contextOriginals instanceof Map ? new Map(contextOriginals) : null,
        sectionOriginals: sectionOriginals instanceof Map ? new Map(sectionOriginals) : null,
        toolDefinitions: Array.isArray(toolDefinitions) ? toolDefinitions : null,
        modelSelection: isObject(context.modelSelection) ? context.modelSelection : null,
        presetId: presetForAgent(agent),
        at: Date.now(),
        messages: messagesBySession.get(sessionId) || [],
        capture: null,
        building: null,
      })
    },
    beginStep(sessionId) {
      observedDuringStep.set(sessionId, [])
      pendingMessages.delete(sessionId)
    },
    prepareMessages(sessionId, rows) {
      pendingMessages.set(sessionId, Array.isArray(rows) ? rows : [])
    },
    commitStep(sessionId) {
      const candidate = pending.get(sessionId)
      pending.delete(sessionId)
      const list = pendingMessages.get(sessionId) || []
      pendingMessages.delete(sessionId)
      const direct = observedDuringStep.get(sessionId)
      observedDuringStep.delete(sessionId)
      const merged = Array.isArray(direct) && direct.length > 0
        ? [...direct.filter((row) => isObject(row) && !list.some((item) => isObject(item) && item.name === row.name)), ...list]
        : list
      if (candidate === undefined) {
        // No assembled candidate (assembly failed, was evicted, or a stale
        // pre-step fired after abort): never mix this step's messages into the
        // previous admitted capture.
        ignoreObservation.add(sessionId)
        return false
      }
      // A successful admission supersedes any earlier missing-candidate step;
      // do not keep suppressing direct session observations for this session.
      ignoreObservation.delete(sessionId)
      messagesBySession.delete(sessionId)
      messagesBySession.set(sessionId, merged)
      candidate.messages = merged
      candidate.capture = null
      candidate.building = null
      staged.delete(sessionId)
      staged.set(sessionId, candidate)
      bump()
      scheduleInventoryFor(merged)
      return true
    },
    discardStep(sessionId) {
      pending.delete(sessionId)
      pendingMessages.delete(sessionId)
      observedDuringStep.delete(sessionId)
      ignoreObservation.delete(sessionId)
    },
    finishStep(sessionId) {
      ignoreObservation.delete(sessionId)
    },
    presetOwnerOf,
    /** Skill names the inventory has seen across live and persisted sessions. */
    knownSkillNames() {
      const names = new Set()
      if (globalCapture && Array.isArray(globalCapture.skills)) {
        for (const row of globalCapture.skills) if (isObject(row) && typeof row.name === 'string') names.add(row.name)
      }
      for (const capture of built.values()) {
        for (const row of capture.skills || []) if (isObject(row) && typeof row.name === 'string') names.add(row.name)
      }
      return names
    },
    /** Add a model-visible injection appended outside pre-step (developer tool notes, compaction checkpoints). */
    observeMessage(sessionId, message, owner) {
      if (ignoreObservation.has(sessionId)) return false
      const row = messageRow(message, null, owner, null, false)
      if (row === null) return false
      // During a pending pre-step decision, keep direct appends in a per-step
      // buffer. Checking only that buffer avoids dropping a repeated kind that
      // is still present in the previous step's captured rows.
      const direct = observedDuringStep.get(sessionId)
      if (direct !== undefined) {
        if (direct.some((item) => isObject(item) && item.name === row.name)) return false
        direct.push(row)
        return true
      }
      const current = messagesBySession.get(sessionId) || []
      if (current.some((item) => isObject(item) && item.name === row.name)) return false
      const next = current.concat([row])
      messagesBySession.delete(sessionId)
      messagesBySession.set(sessionId, next)
      const entry = staged.get(sessionId)
      if (entry) {
        entry.messages = next
        entry.capture = null
      }
      built.delete(sessionId)
      bump()
      scheduleInventoryFor([row])
      return true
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
    forgetSkills,
    ensure: async () => {
      await load()
      if (globalCapture !== null && Date.now() - Number(globalCapture.at) < INVENTORY_TTL_MS) return null
      try { return await rescan() } catch (error) {
        logFailure('capture rescan failed', {}, error)
        return null
      }
    },
    scanning: () => scanning,
    isStale: (capture) => capture !== null && capture !== undefined && diskCaptures.has(capture),
    forSession: async (sessionId) => {
      // A session capture is the most precise answer, but a session that has
      // never been materialized must still show the complete inventory rather
      // than an empty entries page.
      return readSessionCapture(sessionId)
    },
    /**
     * Capture plus the exact revision it belongs to. The latest-capture check
     * and the revision read happen synchronously after the awaited
     * materialization, so a step admitted meanwhile is rebuilt instead of
     * returning the old capture under the new revision.
     */
    forSessionWithRevision: async (sessionId) => {
      while (true) {
        const capture = await readSessionCapture(sessionId)
        const entry = staged.get(sessionId)
        if (entry !== undefined && entry.capture === null) continue
        const latest = entry !== undefined
          ? entry.capture
          : (built.get(sessionId) || (globalCapture !== null ? globalCapture : (Array.from(built.values()).pop() || null)))
        if (latest !== capture) continue
        return { capture, rev }
      }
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
    suppressible: entry.suppressible,
    risk: entry.risk,
    overridden: entry.overridden,
    sent: entry.sent,
    sdk: entry.sdk,
    ineffective: entry.ineffective,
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
function foldError(error, endpoint, payload) {
  const message = String(error && error.message ? error.message : error)
  let code = 'context-presets/error'
  // A competing writer is an expected refusal. Return its diagnostic without
  // logging every failed attempt; permission and I/O errors need a breadcrumb.
  if (error?.code === 'context-presets/lock-busy') {
    code = error.code
  } else if (['context-presets/lock-permission', 'context-presets/lock-io', 'context-presets/write-io'].includes(error?.code)) {
    code = error.code
    const writing = code === 'context-presets/write-io'
    logFailure(writing ? 'state persist failed' : 'state lock failed', {
      endpoint, session: typeof payload?.session === 'string' ? payload.session : '',
      path: statePath() + (writing ? '' : '.lock'),
      errno: Number.isInteger(error.cause?.errno) ? error.cause.errno : undefined,
    }, { code, message })
  }
  return { ok: false, error: { code, message, details: {} } }
}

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
        title: typeof workspace.title === 'string' ? workspace.title : '',
      })
    }
  } catch (error) { /* workspace registry is optional */ }
  return rows
}

function profileIdOf(incoming) {
  if (!isObject(incoming) || typeof incoming.id !== 'string') throw new Error('profile id is required')
  const id = incoming.id.trim()
  if (id.length === 0) throw new Error('profile id is required')
  return id
}

async function snapshot(store, captureStore, sessionId, ctx, clientSelection, view) {
  // Resolve the workspace first, then fetch the capture together with the
  // capture revision it belongs to, and finally take one synchronous state
  // snapshot. A step admitted while workspace lookup is pending is therefore
  // already part of the returned capture/revision pair.
  const resolvedWorkspace = typeof sessionId === 'string' && sessionId.length > 0 ? await store.workspacePathFor(sessionId) : null
  const sessionWithRev = view === 'chip'
    ? { capture: null, rev: captureStore.revision() }
    : await captureStore.forSessionWithRevision(sessionId)
  const sessionCapture = sessionWithRev.capture
  const state = store.state
  const stateRev = store.revision()
  const captureRev = sessionWithRev.rev
  const session = typeof sessionId === 'string' ? ownSession(state.sessions, sessionId) : null
  const pinned = session !== null && typeof session.profile === 'string' && ownProfile(state.profiles, session.profile) !== null
  const liveSelection = usableSelection(clientSelection) || (typeof sessionId === 'string' ? selectionForSession(ctx, sessionId) : null)
  const captureSelection = sessionCapture && sessionCapture.sessionId === sessionId && typeof sessionCapture.model === 'string' ? { model: sessionCapture.model } : null
  const selection = liveSelection || captureSelection || storedSelection(session)
  const storedWorkspace = session && typeof session.workspace === 'string' && session.workspace.length > 0 ? session.workspace : null
  const workspacePath = resolvedWorkspace || storedWorkspace
  const matched = store.bindingFor(selection, workspacePath, state)
  const matchedWorkspace = matched && typeof matched.workspace === 'string' ? matched.workspace : ''
  const workspaceBinding = matched && matchedWorkspace.length > 0 && ownProfile(state.profiles, matched.profile) !== null ? matched.profile : null
  const manualProfile = session !== null && session.mode === 'manual' && ownProfile(state.profiles, session.profile) !== null ? session.profile : null
  const base = {
    ok: true,
    rev: stateRev + ':' + captureRev,
    defaultProfile: state.defaultProfile,
    session: typeof sessionId === 'string' ? sessionId : null,
    sessionProfile: pinned ? session.profile : 'auto',
    sessionMode: session ? (session.mode || 'auto') : 'auto',
    sessionPinned: pinned,
    resolved: manualProfile || store.resolveFor(selection, workspacePath, state),
    currentModel: selection && typeof selection.model === 'string' ? selection.model : null,
    workspace: workspacePath,
    workspaceBinding,
  }
  if (view === 'chip') {
    return {
      ...base,
      profiles: Object.values(state.profiles).map((profile) => {
        const effective = effectiveProfile(state, profile.id) || profile
        return { id: effective.id, label: effective.label }
      }),
      capture: null,
    }
  }
  return {
    ...base,
    profiles: Object.values(state.profiles).map((profile) => effectiveProfile(state, profile.id)).filter(isObject),
    bindings: state.bindings.map((binding) => ({ ...binding })),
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
  const session = ownSession(store.state.sessions, sessionId)
  if (!isObject(session) || typeof session.profile !== 'string' || session.mode === 'manual') return
  const live = usableSelection(clientSelection) || selectionForSession(ctx, sessionId) || storedSelection(session)
  if (!live || typeof live.model !== 'string' || live.model.length === 0) return
  const stagedModel = typeof session.model === 'string' && session.model.length > 0 ? session.model : captureStore.lastModel(sessionId)
  const previous = typeof stagedModel === 'string' && stagedModel.length > 0 ? stagedModel : null
  if (previous !== null && previous !== live.model) {
    await store.repin(sessionId, live)
    return
  }
  if (previous === null) {
    await store.mutate((state) => {
      const current = ownSession(state.sessions, sessionId)
      if (!isObject(current) || current.mode === 'manual' || current.model) return
      current.model = live.model
      if (typeof live.provider === 'string') current.provider = live.provider
    })
  }
}

function handleRpc(store, captureStore, ctx, refreshLive = async () => {}) {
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
        sessionIdOf(sessionId)
        const clientSelection = rpcSelection(body)
        await syncAutoSelection(store, captureStore, ctx, sessionId, clientSelection)
        await refreshLive(sessionId, clientSelection)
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
      case 'inherit-session': {
        // A normal fork has no parentSession in its header. The panel's session
        // controller knows the source id when the user forks, so it forwards it
        // here; this also covers a source that is no longer live.
        const parent = typeof body.parent === 'string' ? body.parent : ''
        const child = typeof body.child === 'string' ? body.child : ''
        if (parent.length === 0 || child.length === 0) throw new Error('parent and child are required')
        sessionIdOf(parent, 'parent session id')
        sessionIdOf(child, 'child session id')
        // An explicit RPC must never overwrite a choice the child already
        // recorded (a manual switch or an earlier inheritance retry).
        const profile = await store.inheritSessionIfUnpinned(child, parent)
        await refreshLive(child)
        return { ok: true, profile: profile && typeof profile.id === 'string' ? profile.id : null }
      }
      case 'apply': {
        // One write for every staged profile plus the binding table. The panel
        // used to send one save-profile per edited profile, each one a full
        // lock/read/persist cycle and a full snapshot response.
        const incoming = Array.isArray(body.profiles) ? body.profiles : []
        const bindings = Array.isArray(body.bindings) ? body.bindings : null
        // A 0.3 client sent two arrays and no format marker. It expects each
        // array to replace only its own rows, and it may send both in one
        // apply. A 0.4 client sends one unified table and marks it explicitly.
        const unifiedBindings = body.format === 'unified'
        const legacyWorkspaceBindings = Array.isArray(body.workspaceBindings) ? body.workspaceBindings : null
        const hasBindingEdit = unifiedBindings
          ? bindings !== null
          : bindings !== null || legacyWorkspaceBindings !== null
        // Normalize every profile before touching live state.
        const rawById = new Map()
        const normalized = incoming.map((raw) => {
          const id = profileIdOf(raw)
          validateSubmittedProfile(raw)
          rawById.set(id, raw)
          return normalizeProfile({ ...raw, id }, id)
        })
        // Resolve session workspaces before taking the write lock. Any session
        // added meanwhile falls back to the sync workspace lookup inside the
        // mutation, so the binding edit, profile edit, and auto-session repin
        // all land in the same candidate state and the same atomic write.
        const rebindPaths = hasBindingEdit ? await store.autoSessionPaths() : null
        await store.mutate((state) => {
          const ids = new Set(Object.keys(state.profiles))
          for (const profile of normalized) ids.add(profile.id)
          const idList = Array.from(ids)
          // Build bindings before mutating profiles.
          const provisional = Object.assign(safeMap(), state.profiles)
          for (const profile of normalized) provisional[profile.id] = profile
          let nextBindings = null
          const buildBindings = (rows) => {
            return normalizeBindings(rows, provisional).bindings
          }
          if (unifiedBindings && bindings !== null) {
            nextBindings = buildBindings(bindings)
          } else if (!unifiedBindings && (bindings !== null || legacyWorkspaceBindings !== null)) {
            // 0.3 kept workspace and model rows in two independent arrays and
            // resolved workspace rows first. Fold each array into its own half
            // of the merged table, workspace first, so a client that sends both
            // does not lose one of them and a client that sends only models
            // does not wipe the workspace rows it never sent.
            const kept = state.bindings.filter((row) => {
              const hasWorkspace = typeof row.workspace === 'string' && row.workspace.length > 0
              const hasModel = typeof row.model === 'string' && row.model.length > 0
              // Rows touching both fields did not exist in 0.3 and cannot be
              // expressed by its two arrays; keep them instead of guessing.
              if (hasWorkspace && hasModel) return true
              return hasWorkspace ? legacyWorkspaceBindings === null : bindings === null
            })
            const nextWorkspace = legacyWorkspaceBindings !== null
              ? legacyWorkspaceBindings.map((row) => (isObject(row)
                ? { ...row, workspace: row.path !== undefined ? row.path : row.workspace }
                : row))
              : []
            nextBindings = buildBindings([...nextWorkspace, ...kept, ...(bindings || [])])
          }
          const submittedById = new Map(normalized.map((profile) => [profile.id, profile]))
          const parentById = new Map()
          for (const profile of normalized) parentById.set(profile.id, parentForSubmission(state, profile, idList, rawById.get(profile.id)))
          const ordered = []
          const marks = new Map()
          const visit = (id) => {
            const mark = marks.get(id)
            if (mark === 2) return
            if (mark === 1) throw new Error('profile tree contains a cycle')
            marks.set(id, 1)
            const parentId = parentById.get(id) || null
            if (parentId !== null && submittedById.has(parentId)) visit(parentId)
            marks.set(id, 2)
            ordered.push(submittedById.get(id))
          }
          for (const profile of normalized) visit(profile.id)
          for (const profile of ordered) {
            const parentId = parentById.get(profile.id) || null
            delete profile.own
            profile.parentId = parentId
            state.profiles[profile.id] = profile
          }
          for (const profile of ordered) renormalizeDescendants(state, profile.id)
          if (nextBindings !== null) {
            state.bindings = nextBindings
            store.rebindSessionsInState(state, rebindPaths)
          }
        })
        // Resolve every live agent now. agent/pre-step runs after tools.resolve,
        // so waiting for it would leave the next step's prompt and tool list on
        // different presets.
        await refreshLive()
        return snapshot(store, captureStore, sessionId, ctx, null, view)
      }
      case 'save-profile': {
        const incoming = body.profile
        const id = profileIdOf(incoming)
        validateSubmittedProfile(incoming)
        await store.mutate((state) => {
          const ids = new Set(Object.keys(state.profiles))
          ids.add(id)
          const profile = normalizeProfile({ ...incoming, id }, id)
          const parentId = parentForSubmission(state, profile, Array.from(ids), incoming)
          delete profile.own
          profile.parentId = parentId
          state.profiles[id] = profile
          renormalizeDescendants(state, id)
        })
        await refreshLive()
        return snapshot(store, captureStore, sessionId, ctx, null, view)
      }
      case 'delete-profile': {
        const id = typeof body.id === 'string' ? body.id : ''
        await store.mutate((state) => {
          if (ownProfile(state.profiles, id) === null) throw new Error('profile not found')
          // A branch has no meaning without its parent, so deleting a profile
          // deletes its whole subtree. Refuse a delete that would leave none.
          const doomed = profileSubtreeIds(state.profiles, id)
          if (Object.keys(state.profiles).length <= doomed.length) throw new Error('at least one profile must remain')
          const doomedIds = new Set(doomed)
          for (const victim of doomed) delete state.profiles[victim]
          for (const profile of Object.values(state.profiles)) {
            if (profileParentOf(state.profiles, profile.id) === null) delete profile.own
          }
          if (doomedIds.has(state.defaultProfile) || ownProfile(state.profiles, state.defaultProfile) === null) {
            state.defaultProfile = Object.keys(state.profiles)[0]
          }
          for (const binding of state.bindings) if (doomedIds.has(binding.profile)) binding.profile = state.defaultProfile
          for (const [id2, value] of Object.entries(state.sessions)) {
            if (doomedIds.has(value.profile)) delete state.sessions[id2]
          }
        })
        await refreshLive()
        return snapshot(store, captureStore, sessionId, ctx, null, view)
      }
      case 'set-default': {
        const id = typeof body.id === 'string' ? body.id : ''
        await store.mutate((state) => {
          if (ownProfile(state.profiles, id) === null) throw new Error('profile not found')
          state.defaultProfile = id
        })
        await refreshLive()
        return snapshot(store, captureStore, sessionId, ctx, null, view)
      }
      case 'set-session': {
        const explicitAuto = body.profile === null || body.profile === undefined || body.profile === ''
        const requested = typeof body.profile === 'string' ? body.profile : 'auto'
        const isAuto = explicitAuto || (requested === 'auto' && ownProfile(store.state.profiles, 'auto') === null)
        const profile = isAuto ? 'auto' : requested
        if (typeof sessionId !== 'string' || sessionId.length === 0) throw new Error('session id is required')
        sessionIdOf(sessionId, 'session id')
        if (!isAuto && ownProfile(store.state.profiles, profile) === null) throw new Error('profile not found')
        const lastModel = captureStore.lastModel(sessionId)
        const clientSelection = rpcSelection(body)
        const liveSelection = selectionForSession(ctx, sessionId)
        const captureSelection = typeof lastModel === 'string' && lastModel.length > 0 ? { model: lastModel } : null
        const existing = ownSession(store.state.sessions, sessionId)
        const selection = clientSelection || liveSelection || captureSelection || storedSelection(existing)
        if (isAuto && (!isObject(existing) || typeof existing.profile !== 'string')) {
          if (isObject(existing)) await store.mutate((state) => { delete state.sessions[sessionId] })
          await refreshLive(sessionId, clientSelection)
          return snapshot(store, captureStore, sessionId, ctx, clientSelection, view)
        }
        const workspacePath = await store.workspacePathFor(sessionId)
          || (isObject(existing) && typeof existing.workspace === 'string' ? existing.workspace : null)
        await store.mutate((state) => {
          const autoId = isAuto ? store.resolveFor(selection, workspacePath, state) : null
          const id = isAuto ? autoId : profile
          const chosen = ownProfile(state.profiles, id) || ownProfile(state.profiles, state.defaultProfile)
          state.sessions[sessionId] = {
            profile: chosen.id,
            mode: isAuto ? 'auto' : 'manual',
            provider: selection && typeof selection.provider === 'string' ? selection.provider : null,
            model: selection && typeof selection.model === 'string' ? selection.model : null,
            workspace: workspacePath || null,
            at: Date.now(),
          }
        })
        await refreshLive(sessionId, selection)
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
  // Set by the plugin disposer so a late agent/created or the startup attach
  // loop cannot re-attach an agent after every entry was released.
  let shuttingDown = false

  void store.ready()
    .then(() => store.rebindAutoSessions())
    .catch((error) => logFailure('init failed', {}, error))
  ctx.effect(() => {
    const timer = setTimeout(() => { void captureStore.rescan().catch((error) => logFailure('catalog init failed', {}, error)) }, 1500)
    return () => {
      clearTimeout(timer)
      void captureStore.dispose().catch((error) => logFailure('catalog flush failed', {}, error))
    }
  })

  const isPinned = (sessionId) => {
    const session = store.state ? ownSession(store.state.sessions, sessionId) : null
    return session !== null && typeof session.profile === 'string' && ownProfile(store.state.profiles, session.profile) !== null
  }

  // A cached pinned flag can outlive the persisted session entry when the
  // target profile is deleted or the session is evicted. Never let it suppress
  // a later pin of a still-human session.
  const syncPinnedFlag = (entry, sessionId) => {
    if (!isObject(entry) || entry.pinned !== true) return
    if (!isPinned(sessionId)) entry.pinned = false
  }

  // The waterfall runs for every assembly; only real agent steps are captured
  // and transformed. Diagnostics (no agent) are left untouched.
  ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const resolved = await next()
    let sessionId = null
    try {
      if (!isObject(context) || !context.agent || !context.agent.session) return resolved
      // A fresh subagent keeps the composition the delegation service built, but
      // it still follows the session that delegated it: spawn, subagent fork, and
      // workflow children all record parentSession. A parentless subagent has no
      // main session to inherit from, so leave its assembly untouched.
      const header = context.agent.session.header
      if (isObject(header) && header.origin === 'subagent' && subagentParentOf(context.agent.session) === null) return resolved
      await store.ready()
      sessionId = String(context.agent.session.id || 'unknown')
      const entry = live.get(sessionId)
      syncPinnedFlag(entry, sessionId)
      if (entry && entry.pendingInherit !== null) await retryPendingInheritance(entry, sessionId)
      // Scan the event log only until the session is known to be pinned. After
      // the first human message this check is O(1) instead of O(history).
      if (entry === undefined || entry.pinned !== true) {
        if (hasHumanHistory(context.agent.session)) {
          if (!entry || entry.pendingInherit === null) {
            await tryPinHumanSession(entry, sessionId, context.modelSelection, context.agent.session, true)
          } else if (isPinned(sessionId)) {
            entry.pinned = true
          }
        } else if (entry && isPinned(sessionId)) {
          entry.pinned = true
        }
      }
      const profile = await resolveStepProfile(entry, sessionId, context.modelSelection, context.agent.session, false)
      if (!isObject(profile)) return resolved
      const applied = applyProfile(resolved, profile)
      captureStore.stage(context, sessionId, profile, resolved, applied, entry ? entry.denied : null, entry ? entry.contextOriginals : null, entry ? entry.toolDefinitions : null, entry ? entry.sectionOriginals : null)
      return applied
    } catch (error) {
      if (sessionId !== null) captureStore.discardStep(sessionId)
      const selection = isObject(context) && isObject(context.modelSelection) ? context.modelSelection : null
      const fallbackSession = sessionId !== null
        ? sessionId
        : (isObject(context) && isObject(context.agent) && isObject(context.agent.session) && context.agent.session.id ? String(context.agent.session.id) : '')
      logFailure('system-prompt apply failed', sessionLogContext(fallbackSession, null, selection, ''), error)
      return resolved
    }
  })

  const releaseHandles = (handles) => {
    if (!Array.isArray(handles)) return
    for (const dispose of handles.splice(0)) {
      try {
        if (typeof dispose === 'function') dispose()
      } catch (error) { /* already gone */ }
    }
  }

  const releaseEntry = (entry) => {
    for (const dispose of entry.disposers.splice(0)) {
      try {
        if (typeof dispose === 'function') dispose()
      } catch (error) { /* already gone */ }
    }
    releaseHandles(entry.toolHandles)
    releaseSkills(entry)
  }

  const releaseSkills = (entry) => {
    releaseHandles(entry.skillHandles)
    const fiber = entry.skillFiber
    entry.skillFiber = null
    if (fiber === null || fiber === undefined) return
    try { void fiber.dispose() } catch (error) { /* already gone */ }
  }

  const releaseContext = (entry) => {
    entry.contextPlan = null
    releaseHandles(entry.contextHandles)
    const fiber = entry.contextFiber
    entry.contextFiber = null
    if (fiber === null) return undefined
    try { return fiber.dispose() } catch (error) { /* already gone */ }
    return undefined
  }

  const releaseComplete = (entry) => {
    releaseHandles(entry.completeHandles)
    const fiber = entry.completeFiber
    entry.completeFiber = null
    if (fiber === null) return undefined
    try { return fiber.dispose() } catch (error) { /* already gone */ }
    return undefined
  }

  const hostPresetIdOf = (agent, explicit) => {
    if (typeof explicit === 'string' && explicit.length > 0) return explicit
    try {
      const registry = ctx.get('agentPresets')
      if (registry) {
        if (agent && agent.ctx && typeof registry.composedPreset === 'function') {
          const id = registry.composedPreset(agent.ctx)
          if (typeof id === 'string' && id.length > 0) return id
        }
        if (agent && agent.session && typeof registry.presetForSession === 'function') {
          const id = registry.presetForSession(agent.session)
          if (typeof id === 'string' && id.length > 0) return id
        }
      }
    } catch (error) { /* preset registry is optional */ }
    return ''
  }

  const shadowSkill = (entry, skillsService, name, trackHandle = true) => {
    if (!isObject(entry) || typeof name !== 'string' || name.length === 0) return false
    if (!(entry.skillShadowNames instanceof Set)) entry.skillShadowNames = new Set()
    if (entry.skillShadowNames.has(name)) return true
    try {
      const dispose = skillsService.register({
        name,
        description: 'Hidden by context presets',
        content: '',
        source: 'runtime',
        provider: 'dsh-context-presets',
        invocation: { modelInvocable: false, userInvocable: false },
      })
      if (trackHandle && typeof dispose === 'function') entry.skillHandles.push(dispose)
      entry.skillShadowNames.add(name)
      return true
    } catch (error) {
      logFailure('skill restriction failed', { session: entry.sessionId, skill: name }, error, { redact: true })
      return false
    }
  }

  const skillListOptions = (agent) => {
    const options = { scope: agent }
    const header = agent && agent.session && agent.session.header ? agent.session.header : null
    if (header && typeof header.cwd === 'string' && header.cwd.length > 0) options.cwd = header.cwd
    return options
  }

  const skillNamesOf = (list) => (Array.isArray(list) ? list : [])
    .map((skill) => String(skill && skill.name ? skill.name : ''))
    .filter((name) => name.length > 0)

  const wantsSkillExclusion = (profile) => isObject(profile)
    && isObject(profile.skills) && profile.skills.mode === 'except'
    && Array.isArray(profile.skills.names) && profile.skills.names.length > 0

  // The signature identifies the desired plan, not a successful registration.
  // Keep the scope and successful effects alive across partial failures: only
  // failed shadows are retried on the next ordinary apply, never on a timer.
  const needsContext = (entry, signature) => entry.contextPlan?.signature !== signature || entry.contextPlan.retry !== null
  const applyContexts = (agent, entry, profile, signature, resolved, direct = null) => {
    if (entry.contextPlan?.signature === signature) return entry.contextPlan.retry?.()
    const released = releaseContext(entry)
    const plan = { signature, retry: null }
    entry.contextPlan = plan
    entry.contextOriginals = new Map()
    const channel = profile.contexts
    if (!isObject(channel) || (channel.mode === 'all' && !resolved)) return released

    const warn = (stage, name) => logFailure('context shadow failed', {
      session: entry.sessionId, profile: profile.id, scope: direct ? 'direct' : 'injected',
      stage, context: name,
    })
    const register = (systemPrompt) => {
      if (entry.contextPlan !== plan || entry.disposed) return
      const pending = []
      const install = (shadow, retry) => {
        try {
          const dispose = systemPrompt.context(shadow)
          if (direct && typeof dispose === 'function') entry.contextHandles.push(dispose)
        } catch (error) {
          // DSH PromptLayer's exact same-scope collision is expected. Other
          // messages can include provider text and must not reach the log.
          if (error?.message === `prompt context "${shadow.name}" is already registered in this scope`) return
          if (!retry) warn('register', shadow.name)
          pending.push(shadow)
        }
      }
      let providers
      try {
        providers = systemPrompt.layers.merge(agent, (layer) => layer.contexts)
      } catch (error) {
        if (!plan.retry) warn('merge')
        plan.retry = () => register(systemPrompt)
        return
      }
      for (const [name, provider] of providers) {
        if (typeof name !== 'string' || !isObject(provider)) continue
        const allowed = channelAllows(channel, name)
        const replacement = resolved?.[name]
        if (allowed && typeof replacement !== 'string') continue
        try {
          const original = typeof provider.text === 'string' ? provider.text
            : typeof provider.text === 'function' ? String(provider.text({ agent, scope: agent }) || '') : ''
          if (original.length > 0) entry.contextOriginals.set(name, clampText(original))
        } catch (error) { /* dynamic provider unavailable */ }
        install({
          name, order: Number.isFinite(provider.order) ? provider.order : 0,
          text: allowed ? replacement : '', required: provider.required === true,
          interpolate: false, [SHADOW_MARK]: true,
        }, false)
      }
      plan.retry = pending.length === 0 ? null : () => {
        for (const shadow of pending.splice(0)) install(shadow, true)
        if (pending.length === 0) plan.retry = null
      }
    }
    if (direct) return register(direct)
    const inject = async () => {
      if (entry.contextPlan !== plan || entry.disposed) return
      try {
        // The injection fiber owns these registrations, including later retries.
        entry.contextFiber = agent.ctx.inject(['systemPrompt'], (scoped) => register(scoped.systemPrompt))
        await entry.contextFiber
      } catch (error) {
        if (entry.contextPlan !== plan) return
        if (plan.retry !== inject) warn('inject')
        plan.retry = inject
        const failed = entry.contextFiber
        entry.contextFiber = null
        try { await failed?.dispose() } catch (disposeError) { /* already gone */ }
      }
    }
    return Promise.resolve(released).then(inject)
  }

  /**
   * Apply every change that can affect the next request synchronously through
   * the agent scope's direct service proxies. The host captures the tool step
   * and assembles the prompt before agent/pre-step, so waiting for a fiber
   * activation or disk write here would leave the first step on the old preset.
   */
  const applyDirectCritical = (agent, entry, profile, presetOverride) => {
    if (!isObject(entry) || entry.disposed === true || !isObject(profile)) return null
    const systemPrompt = directService(agent, 'systemPrompt')
    const toolsService = directService(agent, 'tools')
    if (systemPrompt === null || toolsService === null) return null
    const skillsService = directService(agent, 'skills')
    const presetId = hostPresetIdOf(agent, presetOverride)
    const logSessionId = entry.sessionId || (agent && agent.session && agent.session.id ? String(agent.session.id) : '')
    const logContext = () => sessionLogContext(logSessionId, profile, readSelection(agent), presetId)
    const result = { toolChanged: false, skillChanged: false, contextChanged: false, completeChanged: false }

    const completePlan = wantsCompleteShadow(profile) ? completeShadowPlan(ctx, agent, profile) : []
    const completeSignature = JSON.stringify({ preset: presetId, plan: completePlan })
    if (entry.completeSignature !== completeSignature) {
      releaseComplete(entry)
      const originals = new Map()
      for (const shadow of completePlan) {
        if (typeof shadow.name === 'string' && typeof shadow[SHADOW_SOURCE] === 'string') {
          originals.set(shadow.name, shadow[SHADOW_SOURCE])
        }
      }
      let failed = false
      for (const shadow of completePlan) {
        try {
          const dispose = systemPrompt.section(shadow)
          if (typeof dispose === 'function') entry.completeHandles.push(dispose)
        } catch (error) {
          failed = true
          logFailure('complete section shadow skipped', { ...logContext(), section: shadow.name }, error, { redact: true })
        }
      }
      // Commit the signature only after every shadow registered; a failure is
      // retried on the next apply instead of being hidden by the signature.
      entry.sectionOriginals = failed ? new Map() : originals
      entry.completeSignature = failed ? null : completeSignature
      result.completeChanged = true
    }

    const contextReplacements = isObject(profile.contexts) && isObject(profile.contexts.replace) ? profile.contexts.replace : {}
    const contextVariables = Object.keys(contextReplacements).length > 0 ? promptVariablesFor(ctx, agent) : null
    const contextResolved = contextVariables === null
      ? null
      : Object.fromEntries(Object.entries(contextReplacements).map(([name, text]) => [name, typeof text === 'string' ? interpolate(text, contextVariables) : text]))
    const contextSignature = JSON.stringify({ preset: presetId, id: profile.id, contexts: profile.contexts, resolved: contextResolved })
    if (needsContext(entry, contextSignature)) {
      applyContexts(agent, entry, profile, contextSignature, contextResolved, systemPrompt)
      result.contextChanged = true
    }

    const toolSignature = JSON.stringify({ preset: presetId, id: profile.id, tools: profile.tools })
    if (entry.toolSignature !== toolSignature) {
      releaseHandles(entry.toolHandles)
      entry.denied = new Set()
      entry.toolDefinitions = null
      let failed = false
      try {
        const definitions = listToolSchemas(toolsService, agent)
        entry.toolDefinitions = definitions.map((definition) => ({
          name: String(definition.name || ''),
          description: String(definition.description || ''),
          parameters: definition.parameters,
        }))
      } catch (error) {
        failed = true
        logFailure('tool restriction failed', logContext(), error, { redact: true })
      }
      const deny = isObject(profile.tools) && profile.tools.mode === 'except' && Array.isArray(profile.tools.names)
        ? [...new Set(profile.tools.names.filter((name) => typeof name === 'string' && name.length > 0 && name !== 'run_code'))]
        : []
      if (deny.length > 0) {
        entry.denied = new Set(deny)
        try {
          const dispose = toolsService.restrict({ deny })
          if (typeof dispose === 'function') entry.toolHandles.push(dispose)
        } catch (error) {
          failed = true
          logFailure('tool restriction skipped', logContext(), error, { redact: true })
        }
        // A scope's own registrations and inclusions bypass restrict(). A
        // scoped guard still blocks their execution; capture separately
        // verifies whether the schema was really removed from the request.
        if (typeof toolsService.guard === 'function') {
          try {
            const dispose = toolsService.guard((exec) => {
              if (entry.disposed === true || !isObject(exec) || typeof exec.name !== 'string') return undefined
              if (exec.agent !== undefined && exec.agent !== agent) return undefined
              if (!(entry.denied instanceof Set) || !entry.denied.has(exec.name)) return undefined
              return {
                reason: `tool "${exec.name}" is disabled by context presets`,
                info: { name: 'ContextPresetToolDisabled', code: 'CONTEXT_PRESET_TOOL_DISABLED' },
              }
            })
            if (typeof dispose === 'function') entry.toolHandles.push(dispose)
          } catch (error) {
            failed = true
            logFailure('tool guard skipped', logContext(), error, { redact: true })
          }
        }
      }
      entry.toolSignature = failed ? null : toolSignature
      result.toolChanged = true
    }

    const skillSignature = JSON.stringify({ preset: presetId, id: profile.id, skills: profile.skills })
    if (entry.skillSignature !== skillSignature) {
      releaseSkills(entry)
      entry.skillShadowNames = new Set()
      entry.skillSignature = null
      entry.pendingSkillSignature = skillSignature
      entry.skillNames = null
      entry.pendingSkillDiscovery = false
      if (!wantsSkillExclusion(profile)) {
        entry.skillSignature = skillSignature
        entry.pendingSkillSignature = null
      } else if (skillsService !== null && typeof skillsService.register === 'function') {
        const known = new Set()
        try {
          if (typeof captureStore.knownSkillNames === 'function') {
            for (const name of captureStore.knownSkillNames()) known.add(name)
          }
        } catch (error) { /* inventory is optional */ }
        let failed = false
        for (const name of selectDeny(profile.skills, [...known])) {
          if (!shadowSkill(entry, skillsService, name)) failed = true
        }
        if (typeof skillsService.list === 'function') {
          entry.pendingSkillDiscovery = true
        } else {
          entry.skillSignature = failed ? null : skillSignature
          entry.pendingSkillSignature = null
        }
      } else {
        // The skill service may only be available through ctx.inject(); leave
        // discovery pending for the scoped pass to resolve through a fiber.
        entry.pendingSkillDiscovery = true
      }
      result.skillChanged = true
    }
    return result
  }

  const applySkillsByFiber = async (agent, entry, profile, desired) => {
    const logContext = () => sessionLogContext(entry.sessionId, profile, readSelection(agent), hostPresetIdOf(agent))
    let scopedSkills = null
    let listPromise = null
    let fiber = null
    try {
      fiber = agent.ctx.inject(['skills'], (scoped) => {
        const service = scoped && scoped.skills
        if (!isObject(service) || typeof service.register !== 'function') return
        scopedSkills = service
        if (typeof service.list === 'function') {
          try { listPromise = Promise.resolve(service.list(skillListOptions(agent))) } catch (error) {
            logFailure('skill discovery failed', logContext(), error, { redact: true })
          }
        }
      })
      entry.skillFiber = fiber
      await fiber
    } catch (error) {
      logFailure('skill restriction injection failed', logContext(), error, { redact: true })
      return false
    }
    if (entry.disposed === true || scopedSkills === null || listPromise === null) return false
    let list = null
    try { list = await listPromise } catch (error) {
      logFailure('skill discovery failed', logContext(), error, { redact: true })
      return false
    }
    if (entry.disposed === true || entry.pendingSkillSignature !== desired) return false
    const names = skillNamesOf(list)
    entry.skillNames = new Set(names)
    let failed = false
    for (const name of selectDeny(profile.skills, names)) {
      if (!shadowSkill(entry, scopedSkills, name, false)) failed = true
    }
    return !failed
  }

  const applyDirectScoped = async (agent, entry, profile, presetOverride) => {
    const result = applyDirectCritical(agent, entry, profile, presetOverride)
    if (result === null) return false
    if (entry.pendingSkillDiscovery === true && wantsSkillExclusion(profile)) {
      const desired = JSON.stringify({ preset: hostPresetIdOf(agent, presetOverride), id: profile.id, skills: profile.skills })
      if (entry.pendingSkillSignature !== desired) return true
      const skillsService = directService(agent, 'skills')
      let succeeded = false
      try {
        if (skillsService !== null && typeof skillsService.list === 'function') {
          const list = await skillsService.list(skillListOptions(agent))
          if (entry.disposed === true) return true
          if (entry.pendingSkillSignature !== desired) return true
          const names = skillNamesOf(list)
          entry.skillNames = new Set(names)
          let failed = false
          for (const name of selectDeny(profile.skills, names)) {
            if (!shadowSkill(entry, skillsService, name)) failed = true
          }
          succeeded = !failed
        } else if (skillsService === null) {
          succeeded = await applySkillsByFiber(agent, entry, profile, desired)
          if (entry.disposed === true) return true
        }
      } catch (error) {
        logFailure('skill discovery failed', sessionLogContext(entry.sessionId, profile, readSelection(agent), hostPresetIdOf(agent, presetOverride)), error, { redact: true })
      }
      if (succeeded && entry.pendingSkillSignature === desired) {
        entry.skillSignature = desired
        entry.pendingSkillSignature = null
        entry.pendingSkillDiscovery = false
      }
    }
    return true
  }

  /**
   * Release everything this plugin attached to one agent. It is called by the
   * agent's own lifecycle and by the plugin disposer, so it must be idempotent:
   * after a reload the old pre-step listener and its tool/skill fibers must not
   * keep restricting an agent the new instance now owns.
   */
  const disposeEntry = (entry) => {
    if (!isObject(entry) || entry.disposed === true) return
    entry.disposed = true
    const off = entry.off
    entry.off = null
    if (typeof off === 'function') {
      try { off() } catch (error) { /* already gone */ }
    }
    const offSession = entry.sessionOff
    entry.sessionOff = null
    if (typeof offSession === 'function') {
      try { offSession() } catch (error) { /* already gone */ }
    }
    releaseEntry(entry)
    void releaseContext(entry)
    void releaseComplete(entry)
    captureStore.discardStep(entry.sessionId)
    if (live.get(entry.sessionId) === entry) live.delete(entry.sessionId)
  }

  const applyScopedBody = async (agent, entry, profile, presetOverride) => {
    const scopeLogContext = () => sessionLogContext(
      (entry && (entry.sessionId || (agent && agent.session && agent.session.id ? String(agent.session.id) : ''))) || '',
      profile,
      readSelection(agent),
      hostPresetIdOf(agent, presetOverride),
    )
    try {
      if (entry.disposed === true) return
      entry.sessionId = String(agent.session && agent.session.id ? agent.session.id : '')
      if (!isObject(profile)) return
      if (await applyDirectScoped(agent, entry, profile, presetOverride)) return
      // Tools/skills and runtime contexts change independently: a re-pin after a
      // context-only edit must rebuild the shadow providers without touching the
      // tool/skill fibers, and a tools-only edit must not re-register shadows
      // (each rebuild changes the assembled prompt and breaks the prompt cache).
      const toolSignature = JSON.stringify({ id: profile.id, tools: profile.tools, skills: profile.skills })
      const contextReplacements = isObject(profile.contexts) && isObject(profile.contexts.replace) ? profile.contexts.replace : {}
      const contextVariables = Object.keys(contextReplacements).length > 0 ? promptVariablesFor(ctx, agent) : null
      const contextResolved = contextVariables === null
        ? null
        : Object.fromEntries(Object.entries(contextReplacements).map(([name, text]) => [name, typeof text === 'string' ? interpolate(text, contextVariables) : text]))
      const contextSignature = JSON.stringify({ id: profile.id, contexts: profile.contexts, resolved: contextResolved })
      const completePlan = wantsCompleteShadow(profile) ? completeShadowPlan(ctx, agent, profile) : []
      const completeSignature = JSON.stringify(completePlan)
      const refreshTools = entry.signature !== toolSignature
      const refreshContext = needsContext(entry, contextSignature)
      const refreshComplete = entry.completeSignature !== completeSignature
      if (!refreshTools && !refreshContext && !refreshComplete) return

      if (refreshComplete) {
        const originals = new Map()
        for (const shadow of completePlan) {
          if (typeof shadow.name === 'string' && typeof shadow[SHADOW_SOURCE] === 'string') {
            originals.set(shadow.name, shadow[SHADOW_SOURCE])
          }
        }
        await releaseComplete(entry)
        let completeFailed = false
        if (completePlan.length > 0) {
          try {
            const completeFiber = agent.ctx.inject(['systemPrompt'], (scoped) => {
              try {
                for (const shadow of completePlan) {
                  try {
                    scoped.systemPrompt.section(shadow)
                  } catch (error) {
                    completeFailed = true
                    logFailure('complete section shadow skipped', { ...scopeLogContext(), section: shadow.name }, error, { redact: true })
                  }
                }
              } catch (error) {
                completeFailed = true
                logFailure('complete section shadow failed', scopeLogContext(), error, { redact: true })
              }
            })
            entry.completeFiber = completeFiber
            await completeFiber
          } catch (error) {
            completeFailed = true
            logFailure('complete section shadow injection failed', scopeLogContext(), error, { redact: true })
          }
        }
        entry.sectionOriginals = completeFailed ? new Map() : originals
        entry.completeSignature = completeFailed ? null : completeSignature
      }

      let skillDiscoveryFailed = false
      if (refreshTools) {
        releaseEntry(entry)
        entry.signature = null
        entry.denied = new Set()
        entry.toolDefinitions = null
        let toolFailed = false
        let skillFailed = false

        let skillNames = []
        if (profile.skills && profile.skills.mode === 'except') {
          try {
            const service = ctx.get('skills')
            if (service && typeof service.list === 'function') {
              const skillList = await service.list(skillListOptions(agent))
              skillNames = skillNamesOf(skillList)
            }
          } catch (error) {
            skillDiscoveryFailed = true
            logFailure('skill discovery failed', scopeLogContext(), error, { redact: true })
          }
        }
        const denySkills = selectDeny(profile.skills, skillNames)

        try {
          const toolFiber = agent.ctx.inject(['tools'], (scoped) => {
            try {
              const definitions = listToolSchemas(scoped.tools, agent)
              // Snapshot the model-facing subset while the scope is alive: a
              // capture materialized after the step may no longer see these
              // preset-scoped tools through the live registry.
              entry.toolDefinitions = definitions.map((definition) => ({
                name: String(definition.name || ''),
                description: String(definition.description || ''),
                parameters: definition.parameters,
              }))
              // DSH 0.3 restrict() accepts unknown deny names, so pass the
              // profile's full deny list: tools from included registries or
              // MCP servers can appear after this profile was applied, and the
              // restriction must already cover them. The reserved PTC program
              // entry stays callable.
              const deny = isObject(profile.tools) && profile.tools.mode === 'except' && Array.isArray(profile.tools.names)
                ? [...new Set(profile.tools.names.filter((name) => typeof name === 'string' && name.length > 0 && name !== 'run_code'))]
                : []
              if (deny.length === 0) return
              try {
                scoped.tools.restrict({ deny })
                for (const name of deny) entry.denied.add(name)
              } catch (error) {
                toolFailed = true
                logFailure('tool restriction skipped', scopeLogContext(), error, { redact: true })
              }
            } catch (error) {
              toolFailed = true
              logFailure('tool restriction failed', scopeLogContext(), error, { redact: true })
            }
          })
          // The injection fiber owns every restrict() effect: disposing it lifts them.
          entry.disposers.push(() => { void toolFiber.dispose() })
          await toolFiber
        } catch (error) {
          toolFailed = true
          logFailure('tool restriction injection failed', scopeLogContext(), error, { redact: true })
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
                    source: 'runtime',
                    provider: 'dsh-context-presets',
                    invocation: { modelInvocable: false, userInvocable: false },
                  })
                }
              } catch (error) {
                skillFailed = true
                logFailure('skill restriction failed', scopeLogContext(), error, { redact: true })
              }
            })
            // The injection fiber owns the shadow registrations: disposing it lifts them.
            entry.disposers.push(() => { void skillFiber.dispose() })
            // skills is optional: wait only when it is already present; otherwise the
            // fiber registers the shadows whenever the service appears.
            if (ctx.get('skills') !== undefined) await skillFiber
          } catch (error) {
            skillFailed = true
            logFailure('skill restriction injection failed', scopeLogContext(), error, { redact: true })
          }
        }
        if (skillDiscoveryFailed || toolFailed || skillFailed) {
          entry.signature = null
        } else {
          entry.signature = toolSignature
          entry.pendingSkillDiscovery = false
          entry.pendingSkillSignature = null
        }
      }

      if (refreshContext) {
        await applyContexts(agent, entry, profile, contextSignature, contextResolved)
      }
    } catch (error) {
      logFailure('scoped apply failed', scopeLogContext(), error, { redact: true })
    }
  }

  // One apply at a time per agent: a later profile must not dispose a fiber a
  // previous apply is still registering through.
  const applyScoped = (agent, entry, profile, presetOverride) => {
    if (entry.disposed === true) return Promise.resolve()
    const task = entry.chain.then(
      () => applyScopedBody(agent, entry, profile, presetOverride),
      () => applyScopedBody(agent, entry, profile, presetOverride),
    )
    entry.chain = task.then(() => undefined, () => undefined)
    return task
  }

  /**
   * Push the current profile to live agents immediately after a write. The step
   * loop resolves tools before agent/pre-step, so an update that waits for
   * pre-step arrives one step late: the prompt would be new while the tool
   * schemas still came from the previous preset.
   */
  const refreshLive = async (onlySessionId, selectionOverride) => {
    const entries = onlySessionId === undefined
      ? Array.from(live.values())
      : [live.get(onlySessionId)].filter(isObject)
    for (const entry of entries) {
      let selection = null
      try {
        await store.ready()
        // An explicit client selection is newer than the live agent's model
        // (the host applies it asynchronously); using the agent's stale model
        // here would immediately undo the pin the RPC just wrote.
        selection = usableSelection(selectionOverride) || readSelection(entry.agent)
        const profile = await resolveStepProfile(entry, entry.sessionId, selection, entry.agent.session)
        if (isObject(profile)) await applyScoped(entry.agent, entry, profile)
      } catch (error) {
        logFailure('live refresh failed', sessionLogContext(entry.sessionId, null, selection, ''), error)
      }
    }
  }

  /**
   * Retry a pending subagent/fork inheritance before any pin happens. A busy
   * lock must not turn the child into an unrelated auto session; until the
   * inherited pin can be written, callers use the parent's read-only profile.
   */
  const retryPendingInheritance = async (entry, sessionId) => {
    if (!isObject(entry) || typeof entry.pendingInherit !== 'string' || entry.pendingInherit.length === 0) return false
    if (isPinned(sessionId)) {
      entry.pendingInherit = null
      entry.pinned = true
      return true
    }
    try {
      await store.inheritSessionIfUnpinned(sessionId, entry.pendingInherit)
      entry.pendingInherit = null
      if (isPinned(sessionId)) {
        entry.pinned = true
        return true
      }
      return false
    } catch (error) {
      logFailure('session inheritance persistence failed; continuing read-only', {
        session: sessionId,
        parent: entry.pendingInherit,
        ...sessionLogContext('', null, readSelection(entry.agent), ''),
      }, error)
      return false
    }
  }

  /** Read-only profile while a pending inheritance cannot be persisted yet. */
  const inheritedFallbackProfile = (entry, selection) => {
    if (!isObject(entry) || typeof entry.pendingInherit !== 'string' || entry.pendingInherit.length === 0) return null
    return store.profileForSessionReadonly(entry.pendingInherit, selection)
  }

  /** Resolve one live session's profile with inheritance retry and read-only fallback. */
  const resolveStepProfile = async (entry, sessionId, selection, session, retryInheritance = true) => {
    syncPinnedFlag(entry, sessionId)
    if (retryInheritance) await retryPendingInheritance(entry, sessionId)
    if (isObject(entry) && typeof entry.pendingInherit === 'string' && !isPinned(sessionId)) {
      const inherited = inheritedFallbackProfile(entry, selection)
      if (isObject(inherited)) return inherited
    }
    try {
      const profile = await store.profileForStep(sessionId, selection, session)
      if (isObject(profile)) return profile
    } catch (error) {
      logFailure('profile resolution failed; using read-only fallback', sessionLogContext(sessionId, null, selection, ''), error)
    }
    const fallback = inheritedFallbackProfile(entry, selection) || store.profileForSync(sessionId, selection, session)
    return isObject(fallback) ? fallback : null
  }

  /** Synchronous spelling for session-event handlers; never auto-pins a pending child. */
  const resolveSyncProfile = (entry, sessionId, selection, session) => {
    if (isObject(entry) && typeof entry.pendingInherit === 'string' && !isPinned(sessionId)) {
      const inherited = inheritedFallbackProfile(entry, selection)
      if (isObject(inherited)) return inherited
    }
    return store.profileForSync(sessionId, selection, session)
  }

  const tryPinHumanSession = async (entry, sessionId, selection, session, entered) => {
    if (!entered) return
    syncPinnedFlag(entry, sessionId)
    if (isObject(entry) && typeof entry.pendingInherit === 'string' && !isPinned(sessionId)) return
    if (isObject(entry) && entry.pinned === true) return
    try {
      await store.pin(sessionId, selection, session)
      if (isObject(entry)) entry.pinned = true
    } catch (error) {
      logFailure('session pin persistence failed; continuing read-only', sessionLogContext(sessionId, null, selection, ''), error)
    }
  }

  const attachAgent = async (agent, source = 'resume') => {
    let entry = null
    let sessionId = ''
    try {
      if (shuttingDown) return
      if (!agent || !agent.ctx || !agent.session) return
      sessionId = String(agent.session.id || '')
      if (sessionId.length === 0) return
      if (live.has(sessionId)) return
      // Every subagent follows the session that delegated it: a fresh spawn and a
      // subagent fork both record parentSession. A parentless subagent keeps the
      // composition the delegation service built.
      const header = agent.session.header
      const subagentParent = subagentParentOf(agent.session)
      if (isObject(header) && header.origin === 'subagent' && subagentParent === null) return
      entry = {
        agent, sessionId, disposers: [], signature: null, contextPlan: null, completeSignature: null,
        toolSignature: null, skillSignature: null, toolHandles: [], skillHandles: [], completeHandles: [], contextHandles: [],
        skillShadowNames: new Set(), skillNames: null, pendingSkillDiscovery: false, pendingSkillSignature: null,
        skillFiber: null,
        denied: new Set(), toolDefinitions: null, contextFiber: null, completeFiber: null,
        contextOriginals: null, sectionOriginals: null, chain: Promise.resolve(),
        pinned: false, off: null, sessionOff: null, presetOwner: null, disposed: false, pendingInherit: null,
      }
      live.set(sessionId, entry)
      const initialSelection = readSelection(agent)
      await store.ready()
      // A fork's own later choice lives in state.sessions. Never overwrite it on
      // resume; only a brand-new fork or a seeded child with no recorded choice
      // still needs the parent's preset.
      const pinnedBefore = isPinned(sessionId)
      let inheritedParentId = null
      if (source === 'startup' || !pinnedBefore) {
        if (subagentParent !== null) inheritedParentId = subagentParent
        else if (isObject(header) && header.isSeeded === true) inheritedParentId = store.inferForkParent(agent.session)
      }
      if (inheritedParentId !== null) entry.pendingInherit = inheritedParentId
      if (isPinned(sessionId)) {
        entry.pinned = true
        entry.pendingInherit = null
      } else if (entry.pendingInherit !== null) {
        await retryPendingInheritance(entry, sessionId)
      }
      if (!entry.pinned && hasHumanHistory(agent.session) && entry.pendingInherit === null) {
        await tryPinHumanSession(entry, sessionId, initialSelection, agent.session, true)
      }
      let initialProfile = await resolveStepProfile(entry, sessionId, initialSelection, agent.session, false)
      if (!isObject(initialProfile)) initialProfile = resolveSyncProfile(entry, sessionId, initialSelection, agent.session)
      // Run as the outermost pre-step listener. Other plugins (agent-instructions,
      // time-context, plan-mode, tool-skill, ...) append their durable readings
      // after calling next(), so an inner listener never sees them. Prepending
      // lets next() return the complete decision this step is about to admit.
      const off = agent.ctx.on('agent/pre-step', async (step, next) => {
        captureStore.beginStep(sessionId)
        let decision
        try {
          decision = await next()
        } catch (error) {
          captureStore.discardStep(sessionId)
          throw error
        }
        if (entry.disposed === true) {
          captureStore.discardStep(sessionId)
          return decision
        }
        let returned = decision
        let stepSelection = null
        let stepProfile = null
        try {
          await store.ready()
          syncPinnedFlag(entry, sessionId)
          const selection = isObject(step) && isObject(step.modelSelection) ? step.modelSelection : readSelection(agent)
          stepSelection = selection
          const human = hasHumanMessages(isObject(step) ? step.messages : null) || (entry.pinned !== true && hasHumanHistory(agent.session))
          const rejected = isObject(decision) && decision.kind === 'reject'
          const entered = isObject(decision) && decision.kind !== 'reject' && Array.isArray(decision.messages) && decision.messages.length > 0
          if (entry.pendingInherit !== null) await retryPendingInheritance(entry, sessionId)
          if (human && entered) {
            await tryPinHumanSession(entry, sessionId, selection, agent.session, true)
          }
          const profile = await resolveStepProfile(entry, sessionId, selection, agent.session, false)
          if (isObject(profile)) stepProfile = profile
          if (rejected) {
            captureStore.discardStep(sessionId)
            return decision
          }
          if (isObject(profile)) {
            await applyScoped(agent, entry, profile)
            const owner = await captureStore.presetOwnerOf(agent)
            entry.presetOwner = owner
            // Update even when the step injected nothing: otherwise the previous
            // step's messages stay in the capture and are shown as current. Keep
            // suppressed rows in the capture so the panel reports them as off.
            captureStore.prepareMessages(sessionId, messageRows(decision, step && step.step, owner, profile.messages))
            returned = filterDecisionMessages(decision, profile.messages)
          } else {
            captureStore.discardStep(sessionId)
          }
        } catch (error) {
          captureStore.discardStep(sessionId)
          logFailure('pre-step apply failed', sessionLogContext(sessionId, stepProfile, stepSelection, ''), error)
        }
        return returned
      }, { prepend: true })
      entry.off = off
      // Session events arrive through the agent-scoped carrier, so this
      // listener only sees this agent's session. Direct appends (compaction
      // checkpoint, tool-availability developer messages) and model switches
      // are handled here instead of through an unscoped global listener.
      entry.sessionOff = typeof agent.ctx.on === 'function'
        ? agent.ctx.on('session/event', (subject, event) => {
          if (entry.disposed === true) return
          if (!isObject(subject) || String(subject.id || '') !== sessionId) return
          if (!isObject(event)) return
          if (event.type === 'step/start') {
            captureStore.commitStep(sessionId)
            return
          }
          if (event.type === 'step/end') {
            captureStore.finishStep(sessionId)
            return
          }
          if (event.type === 'turn/end') {
            // A turn can abort or end without admitting the assembled step
            // (decision reject/empty, abort after assembly). Drop the candidate
            // and any per-step message buffers so they neither linger nor get
            // mixed into the next step.
            captureStore.discardStep(sessionId)
            return
          }
          if (event.type === 'model/selection') {
            const liveSelection = readSelection(agent)
            const selection = isObject(event.data) ? event.data : liveSelection
            // Two rapid switches can deliver their events out of order; only
            // the selection the agent currently reports may rewrite the pin.
            if (isObject(liveSelection) && typeof liveSelection.model === 'string' && isObject(selection)
              && typeof selection.model === 'string' && liveSelection.model !== selection.model) return
            const existing = store.state ? store.state.sessions[sessionId] : null
            if (isObject(existing) && existing.mode === 'manual' && typeof existing.profile === 'string') {
              // A manual pin keeps its profile id, but complete/shadow text can
              // still contain model-derived variables ({{model}}, ...). The
              // host assembles the prompt before pre-step, so refresh those
              // synchronously for the very next request.
              const manualProfile = resolveSyncProfile(entry, sessionId, selection, agent.session)
              if (isObject(manualProfile)) {
                // Direct services only speed this up; the injected fallback
                // must still run so the next request sees the new variables.
                applyDirectCritical(agent, entry, manualProfile)
                void applyScoped(agent, entry, manualProfile).catch((error) => logFailure('model switch apply failed', sessionLogContext(sessionId, manualProfile, selection, ''), error, { redact: true }))
              }
              return
            }
            // Apply synchronously before the next request starts: the host
            // captures ToolStep and assembles the prompt before agent/pre-step,
            // so the async persistence/repin below cannot change this step.
            const syncProfile = resolveSyncProfile(entry, sessionId, selection, agent.session)
            if (isObject(syncProfile)) {
              applyDirectCritical(agent, entry, syncProfile)
              void applyScoped(agent, entry, syncProfile).catch((error) => logFailure('model switch apply failed', sessionLogContext(sessionId, syncProfile, selection, ''), error, { redact: true }))
            }
            void (async () => {
              let targetProfile = null
              try {
                await store.ready()
                if (entry.disposed === true) return
                const current = store.state.sessions[sessionId]
                if (isObject(current) && current.mode === 'manual' && typeof current.profile === 'string') return
                const live = readSelection(agent)
                if (isObject(live) && typeof live.model === 'string' && isObject(selection)
                  && typeof selection.model === 'string' && live.model !== selection.model) return
                const profile = typeof entry.pendingInherit === 'string'
                  ? await resolveStepProfile(entry, sessionId, selection, agent.session)
                  : await store.repin(sessionId, selection)
                targetProfile = profile
                if (entry.disposed === true) return
                await applyScoped(agent, entry, profile)
              } catch (error) {
                logFailure('model switch apply failed', sessionLogContext(sessionId, targetProfile, selection, ''), error, { redact: true })
                if (entry.disposed !== true) {
                  const fallback = resolveSyncProfile(entry, sessionId, selection, agent.session)
                  if (isObject(fallback)) {
                    applyDirectCritical(agent, entry, fallback)
                    await applyScoped(agent, entry, fallback).catch((applyError) => logFailure('model switch fallback apply failed', sessionLogContext(sessionId, fallback, selection, ''), applyError, { redact: true }))
                  }
                }
              }
            })()
            return
          }
          if (event.type === 'agent-preset/selected') {
            const presetId = isObject(event.data) && typeof event.data.agentPreset === 'string' ? event.data.agentPreset : ''
            const profile = resolveSyncProfile(entry, sessionId, readSelection(agent), agent.session)
            // The host recomposed the scope parent before appending this event.
            // Force every scoped artifact to rebuild against the new host preset
            // so complete shadows, contexts, tool snapshots and skill shadows do
            // not leak from the preset the session just left.
            captureStore.forgetSkills(sessionId)
            entry.completeSignature = null
            entry.contextPlan = null
            entry.toolSignature = null
            entry.skillSignature = null
            entry.signature = null
            entry.pendingSkillDiscovery = false
            entry.pendingSkillSignature = null
            entry.sectionOriginals = new Map()
            entry.contextOriginals = new Map()
            entry.denied = new Set()
            entry.toolDefinitions = null
            entry.skillShadowNames = new Set()
            entry.skillNames = null
            releaseEntry(entry)
            void releaseContext(entry)
            void releaseComplete(entry)
            if (isObject(profile)) {
              applyDirectCritical(agent, entry, profile, presetId)
              void applyScoped(agent, entry, profile, presetId).catch((error) => logFailure('host preset switch apply failed', sessionLogContext(sessionId, profile, readSelection(agent), presetId), error, { redact: true }))
            }
            return
          }
          const message = event.type === 'user/message'
            ? event.data
            : event.type === 'developer/message' && isObject(event.data)
              ? event.data.message
              : null
          if (!isObject(message) || !isObject(message.source)) return
          captureStore.observeMessage(sessionId, message, entry.presetOwner || null)
        })
        : () => {}
      agent.ctx.effect(() => () => { disposeEntry(entry) })
      if (isObject(initialProfile)) {
        try { await applyScoped(agent, entry, initialProfile) } catch (error) { logFailure('initial apply failed', sessionLogContext(sessionId, initialProfile, initialSelection, ''), error) }
      }
    } catch (error) {
      logFailure('agent hook failed', { session: sessionId, source }, error)
      if (entry !== null && entry.disposed !== true) disposeEntry(entry)
    }
  }

  ctx.on('agent/created', async (payload) => { await attachAgent(payload && payload.agent, payload && payload.source) })
  // A plugin reload (HMR or the Plugins page) does not replay agent/created for
  // agents that were already live. Attach them explicitly so a profile edit
  // follows the preset name without waiting for a DSH restart.
  ctx.inject(['agents'], (scope) => {
    const registry = scope.agents
    if (!isObject(registry) || typeof registry.list !== 'function') return
    void (async () => {
      try {
        for (const agent of registry.list() || []) await attachAgent(agent, 'resume')
      } catch (error) {
        logFailure('existing agent attach failed', {}, error)
      }
    })()
  })
  // Release agent-scoped listeners and fibers on plugin unload. Agents outlive
  // a plugin reload, so waiting for agent.ctx disposal would leave the old
  // pre-step listener and tool restrictions active beside the new instance.
  ctx.effect(() => () => {
    shuttingDown = true
    for (const entry of Array.from(live.values())) disposeEntry(entry)
  })

  // RPC: the panel and the composer chip both talk to this one handler.
  const handle = handleRpc(store, captureStore, ctx, refreshLive)
  // connection.rpc.handle() mounts its route on webServer, so wait for both
  // instead of racing connection before the WebServer service is provided.
  ctx.inject(['connection', 'webServer'], (scope) => {
    const connection = scope.connection
    const rpc = connection && isObject(connection.rpc) ? connection.rpc : null
    if (!rpc || typeof rpc.handle !== 'function') {
      logFailure('connection.rpc unavailable; panel disabled', {})
      return
    }
    const rpcHandler = async (endpoint, payload, signal, peer) => {
      const principal = peer && peer.principal
      if (!isObject(principal) || principal.kind !== 'owner') {
        return { ok: false, error: { code: 'context-presets/forbidden', message: 'context-presets RPC requires owner access', details: {} } }
      }
      try {
        return { ok: true, value: await handle(endpoint, payload) }
      } catch (error) {
        return foldError(error, endpoint, payload)
      }
    }
    try {
      scope.effect(() => rpc.handle(RPC_PATH, rpcHandler), 'context-presets rpc')
    } catch (error) {
      logFailure('RPC registration failed', {}, error)
    }
  })
}

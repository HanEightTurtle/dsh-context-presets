// Offline smoke test: fake cordis context + fake web request/reply.
// Isolated data home so a real user's profiles are never touched.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const testHome = fileURLToPath(new URL('./.test-home', import.meta.url))
process.env.DSH_HOME = testHome
// Keep the catalog debounce short so the persistence assertions stay fast.
process.env.DSH_CONTEXT_PRESETS_PERSIST_MS = '30'
rmSync(process.env.DSH_HOME, { recursive: true, force: true })
mkdirSync(testHome + '/storages/context-presets', { recursive: true, mode: 0o700 })
// A catalog left by a previous run, in the shipped format (version 1).
writeFileSync(testHome + '/storages/context-presets/catalog.json', JSON.stringify({
  version: 1, at: Date.now() - 1000, global: null,
  sessions: {
    'session-persisted': {
      id: 'persisted-capture', at: Date.now() - 1000, version: 1, scope: 'session', sessionId: 'session-persisted',
      profileId: null, provider: null, model: null, ptc: false,
      sections: [{ name: 'persisted:section', channel: 'sections', group: 'persisted', owner: 'host', origin: 'builtin', provider: 'host', chars: 6, tokens: 1, on: true, overridden: false, text: 'persisted', source: 'persisted' }],
      contexts: [], tools: [], skills: [],
      messages: [
        { name: 'tool-registry', channel: 'messages', group: 'tool-registry', origin: 'message', provider: 'tool-registry', chars: 4, on: true, blocked: false, overridden: false, text: 'tool', source: 'tool' },
        { name: 'runtime-context', channel: 'messages', group: 'runtime-context', origin: 'message', provider: 'runtime-context', chars: 3, on: true, blocked: false, overridden: false, text: 'cwd', source: 'cwd' },
        { name: 'time-context', channel: 'messages', group: 'time-context', origin: 'preset', provider: 'standard', chars: 4, on: true, blocked: false, overridden: false, text: 'time', source: 'time' },
      ],
      totals: { sections: 1, contexts: 0, tools: 0, skills: 0, messages: 0, all: 1 },
      host: { system: null, tools: null, messages: null, window: null },
    },
    // A hand-edited/older entry that is missing every optional array: the loader
    // must normalize it rather than let record() throw on item.contexts.
    'session-broken': {
      id: 'broken-capture', at: Date.now() - 2000, version: 1, scope: 'session', sessionId: 'session-broken',
      profileId: null, provider: null, model: null, ptc: false,
      sections: [{ name: 'broken:section', channel: 'sections', group: 'broken', owner: 'host', origin: 'builtin', provider: 'host', chars: 1, tokens: 1, on: true, overridden: false, text: 'x', source: 'x' }],
    },
  },
}))
globalThis.window = {
  __ModuleLoader__: { load(definition) { globalThis.__clientDef = definition } },
  addEventListener() {},
  removeEventListener() {},
  innerWidth: 1200,
  innerHeight: 800,
}
globalThis.document = {
  body: {},
  visibilityState: 'visible',
  activeElement: null,
  addEventListener() {},
  removeEventListener() {},
  createElement() { return { style: {}, setAttribute() {}, select() {}, remove() {}, appendChild() {} } },
}
// A small but real hook runtime: a state update re-renders, effects run with a
// dependency check and clean up, and refs persist across renders. The previous
// stand-in injected hook values positionally and no-oped useEffect, so it could
// only prove that a render path does not throw; it could not exercise a poll, a
// toggle or the chip menu.
let hookSlots = []
let hookCursor = 0
let renderInstance = null
let renderScheduled = false
let pendingEffects = []
let hookScopes = new Map()
let currentScope = "root"

const sameDeps = (left, right) => Array.isArray(left) && Array.isArray(right)
  && left.length === right.length && left.every((value, index) => Object.is(value, right[index]))

const fakeReact = {
  createElement(type, props, ...children) { return { type, props: props || {}, children } },
  Fragment: 'Fragment',
  useState(initial) {
    const index = hookCursor++
    if (!(index in hookSlots)) hookSlots[index] = { value: typeof initial === 'function' ? initial() : initial }
    const slot = hookSlots[index]
    return [slot.value, (next) => {
      const value = typeof next === 'function' ? next(slot.value) : next
      if (Object.is(value, slot.value)) return
      slot.value = value
      scheduleRender()
    }]
  },
  useRef(initial) {
    const index = hookCursor++
    if (!(index in hookSlots)) hookSlots[index] = { current: initial === undefined ? null : initial }
    return hookSlots[index]
  },
  useCallback(fn, deps) {
    const index = hookCursor++
    const previous = hookSlots[index]
    if (!previous || !sameDeps(previous.deps, deps)) hookSlots[index] = { fn, deps }
    return hookSlots[index].fn
  },
  useMemo(fn, deps) {
    const index = hookCursor++
    const previous = hookSlots[index]
    if (previous && sameDeps(previous.deps, deps)) return previous.value
    const value = fn()
    hookSlots[index] = { value, deps }
    return value
  },
  useEffect(fn, deps) {
    const index = hookCursor++
    const previous = hookSlots[index]
    if (previous && sameDeps(previous.deps, deps)) return
    hookSlots[index] = { deps }
    pendingEffects.push({ scope: currentScope, index, fn })
  },
}

function scheduleRender() {
  if (renderScheduled || renderInstance === null) return
  renderScheduled = true
  queueMicrotask(() => {
    renderScheduled = false
    renderOnce()
  })
}

const hookScope = (key) => {
  let scope = hookScopes.get(key)
  if (!scope) {
    scope = { slots: [], cleanups: new Map() }
    hookScopes.set(key, scope)
  }
  return scope
}

// Expand nested function components (Toggle, Styles, Drawer, ...) the way
// React would: each instance keeps its own hook slots and effect cleanups, so
// child effects and state updates work too.
function expandTree(node, path = "root") {
  if (Array.isArray(node)) return node.map((child, index) => expandTree(child, path + "/" + index))
  if (!node || typeof node !== 'object') return node
  if (typeof node.type === 'function') {
    const key = path + "/" + (node.type.name || "component") + ":" + String(node.props && node.props.key !== undefined ? node.props.key : "")
    const saved = { scope: currentScope, slots: hookSlots, cursor: hookCursor }
    currentScope = key
    hookSlots = hookScope(key).slots
    hookCursor = 0
    try {
      return expandTree(node.type(node.props), key)
    } finally {
      currentScope = saved.scope
      hookSlots = saved.slots
      hookCursor = saved.cursor
    }
  }
  if (node.children) return { ...node, children: node.children.map((child, index) => expandTree(child, path + "/" + index)) }
  return node
}

function renderOnce() {
  if (renderInstance === null) return
  currentScope = "root"
  hookSlots = hookScope("root").slots
  hookCursor = 0
  pendingEffects = []
  const tree = expandTree(renderInstance.component(renderInstance.props), "root")
  for (const effect of pendingEffects) {
    const scope = hookScope(effect.scope)
    const previous = scope.cleanups.get(effect.index)
    if (typeof previous === 'function') previous()
    const cleanup = effect.fn()
    if (typeof cleanup === 'function') scope.cleanups.set(effect.index, cleanup)
    else scope.cleanups.delete(effect.index)
  }
  renderInstance.tree = tree
}

function mount(component, props) {
  hookScopes = new Map()
  currentScope = "root"
  hookSlots = hookScope("root").slots
  hookCursor = 0
  pendingEffects = []
  renderScheduled = false
  renderInstance = { component, props: props || {}, tree: null }
  renderOnce()
  return {
    tree: () => (renderInstance === null ? null : renderInstance.tree),
    update(nextProps) {
      if (renderInstance === null) return
      renderInstance.props = { ...renderInstance.props, ...(nextProps || {}) }
      renderOnce()
    },
    unmount() {
      for (const scope of hookScopes.values()) {
        for (const cleanup of scope.cleanups.values()) if (typeof cleanup === 'function') cleanup()
      }
      hookScopes = new Map()
      renderInstance = null
    },
  }
}

const settle = async (rounds = 10) => {
  for (let index = 0; index < rounds; index += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}
const bindingsRevFrom = async (rpcCall) => (await rpcCall('state', {})).value.bindingsRev
const waitForValue = async (probe, predicate, message, timeout = 5000) => {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = await probe()
    if (predicate(value)) return value
    if (Date.now() >= deadline) throw new Error(message + ' (last: ' + JSON.stringify(value) + ')')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

function findAll(node, predicate, found = []) {
  if (node === null || node === undefined) return found
  if (Array.isArray(node)) { for (const item of node) findAll(item, predicate, found); return found }
  if (typeof node !== 'object') return found
  if (predicate(node)) found.push(node)
  if (node.children) findAll(node.children, predicate, found)
  return found
}

function textOf(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (!node || typeof node !== 'object') return ''
  return textOf(node.children || [])
}
const fakeRequire = (name) => {
  if (name === 'react') return fakeReact
  if (name === 'react-dom') return { createPortal(node) { return node } }
  throw new Error('unknown module ' + name)
}
await import(new URL('./client.js', import.meta.url).href)
const client = globalThis.__clientDef.factory(fakeRequire)
if (client.inject.length !== 3 || client.inject.includes('sessions') || client.inject.includes('modelDirectories')) {
  throw new Error('client inject should keep sessions/modelDirectories optional: ' + JSON.stringify(client.inject))
}

const registrations = []
let rpcHandler = async () => ({ ok: true, value: {} })
let chipDirectory = null
const slotCtx = {
  inject(deps, callback) {
    callback({ slots: this.slots, connection: this.connection, sessions: this.sessions,
      modelDirectories: { directoryFor: () => chipDirectory } })
  },
  effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
  locale: {
    register() { return () => {} },
    bind() { return (key) => key },
  },
  slots: {
    inject(name, callback) {
      const result = callback()
      if (result && typeof result.next === 'function') { let step = result.next(); while (step.done !== true) step = result.next() }
      return () => {}
    },
    register(options, component) { registrations.push({ name: options.name, id: options.id, key: options.key, label: options.label, component }); return () => {} },
  },
  connection: { rpc: { call: (...args) => rpcHandler(...args) } },
  sessions: { fork: async () => 'session-fork-child' },
}
client.apply(slotCtx)
if (registrations.length !== 4) throw new Error('slot registrations: ' + registrations.length)
const forkInheritanceCalls = []
const originalClientRpc = slotCtx.connection.rpc.call
slotCtx.connection.rpc.call = (...args) => { forkInheritanceCalls.push(args); return Promise.resolve({ ok: true, value: {} }) }
const forkChild = await slotCtx.sessions.fork({ sessionId: 'session-fork-source' })
slotCtx.connection.rpc.call = originalClientRpc
if (forkChild !== 'session-fork-child') throw new Error('client fork hook changed the child id: ' + forkChild)
if (!forkInheritanceCalls.some(([, endpoint, payload]) => endpoint === 'inherit-session' && payload.parent === 'session-fork-source' && payload.child === 'session-fork-child')) {
  throw new Error('client fork hook did not forward the source session')
}
console.log('SLOTS OK', JSON.stringify(registrations))

// --- overlapping client applies keep one fork hook and restore the original ---
const makeForkClientCtx = (sessions, calls) => {
  let disposeSessions = () => {}
  const ctx = {
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    inject(deps, callback) {
      if (deps.includes('sessions')) {
        let scopeCleanup = null
        callback({
          sessions,
          effect(fn) { scopeCleanup = fn(); return () => { scopeCleanup = null } },
        })
        const disposable = { dispose: async () => {
          if (typeof scopeCleanup !== 'function') return
          const cleanup = scopeCleanup
          scopeCleanup = null
          cleanup()
        } }
        disposeSessions = () => disposable.dispose()
        return disposable
      }
      if (deps.includes('modelDirectories')) {
        callback({ modelDirectories: null })
        return { dispose: async () => {} }
      }
      return { dispose: async () => {} }
    },
    locale: { register() { return () => {} }, bind() { return (key) => key } },
    slots: { inject() { return () => {} }, register() { return () => {} } },
    connection: { rpc: { call: async (...args) => { calls.push(args); return { ok: true, value: {} } } } },
  }
  return { ctx, disposeSessions: () => disposeSessions() }
}
let forkOriginalCalls = 0
const forkOriginal = async function (options) {
  forkOriginalCalls += 1
  return 'child:' + options.sessionId
}
const sharedSessions = { fork: forkOriginal }
const forkCallsA = []
const forkCallsB = []
const clientA = globalThis.__clientDef.factory(fakeRequire)
const clientB = globalThis.__clientDef.factory(fakeRequire)
const forkCtxA = makeForkClientCtx(sharedSessions, forkCallsA)
const forkCtxB = makeForkClientCtx(sharedSessions, forkCallsB)
clientA.apply(forkCtxA.ctx)
const firstForkWrapper = sharedSessions.fork
if (firstForkWrapper === forkOriginal || typeof firstForkWrapper !== 'function') {
  throw new Error('first client apply did not wrap sessions.fork')
}
clientB.apply(forkCtxB.ctx)
const secondForkWrapper = sharedSessions.fork
if (secondForkWrapper === firstForkWrapper || secondForkWrapper.__dshContextPresetsForkHook !== true) {
  throw new Error('second client apply did not install its own fork hook')
}
if (secondForkWrapper.__dshContextPresetsOriginal !== forkOriginal) {
  throw new Error('overlapping client apply nested the fork hook')
}
const sharedChild = await sharedSessions.fork({ sessionId: 'shared-source' })
if (sharedChild !== 'child:shared-source' || forkOriginalCalls !== 1) {
  throw new Error('overlapping fork hook called the original twice: ' + JSON.stringify({ sharedChild, forkOriginalCalls }))
}
if (forkCallsA.some(([, endpoint]) => endpoint === 'inherit-session')) {
  throw new Error('stale client fork hook still forwarded inheritance')
}
if (forkCallsB.filter(([, endpoint, payload]) => endpoint === 'inherit-session' && payload.parent === 'shared-source' && payload.child === 'child:shared-source').length !== 1) {
  throw new Error('current client fork hook did not forward inheritance once: ' + JSON.stringify(forkCallsB))
}
await forkCtxA.disposeSessions()
if (sharedSessions.fork !== secondForkWrapper) {
  throw new Error('disposing an older client apply removed the newer fork hook')
}
await forkCtxB.disposeSessions()
if (sharedSessions.fork !== forkOriginal) {
  throw new Error('client fork hook did not restore the original after teardown')
}
const uninstalledChild = await sharedSessions.fork({ sessionId: 'after-teardown' })
if (uninstalledChild !== 'child:after-teardown' || forkCallsB.some(([, endpoint, payload]) => payload && payload.parent === 'after-teardown')) {
  throw new Error('restored client fork hook still forwarded inheritance')
}
console.log('CLIENT FORK HOOK RELOAD OK')

const hostModule = await import(new URL('./index.js', import.meta.url).href)
const { apply, version } = hostModule
if (hostModule.inject.length !== 2 || hostModule.inject.includes('connection')) {
  throw new Error('Host inject must keep connection optional: ' + JSON.stringify(hostModule.inject))
}
const packageJson = JSON.parse(readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8'))
if (packageJson.version !== version) throw new Error('package.json version ' + packageJson.version + ' != plugin version ' + version)

// Run with distinct homes before the main Host starts its background scan.
// Only exercise the RPC-triggered debounce; no delayed startup scan may escape
// its fixture and write into the next test's DSH_HOME.
for (const scenario of ['migrate', 'changed', 'coexist', 'metadata']) {
  const home = testHome + '/catalog-' + scenario
  const primary = home + '/storages/context-presets/catalog.json'
  const legacy = home + '/context-presets/catalog.json'
  mkdirSync(home + '/storages/context-presets', { recursive: true })
  mkdirSync(home + '/context-presets', { recursive: true })
  const seed = (id) => JSON.stringify({ version: 1, sessions: {}, global: { id, at: Date.now(), sections: [] } }, null, 2) + '\n'
  const old = seed('old')
  const saved = seed('primary')
  if (scenario !== 'metadata') writeFileSync(legacy, old)
  if (scenario === 'coexist' || scenario === 'metadata') writeFileSync(primary, saved)
  if (scenario === 'coexist') utimesSync(legacy, new Date(), new Date(Date.now() + 60000))
  const host = makeHostCtx()
  let hostCleanups = []
  host.ctx.effect = (fn) => {
    // Keep the startup scan timer from outliving this scenario, while still
    // capturing the plugin disposer so the changed-source case can flush the
    // catalog write deterministically after rewriting the legacy file.
    const originalSetTimeout = globalThis.setTimeout
    globalThis.setTimeout = (cb, ms, ...args) => (ms === 1500 ? originalSetTimeout(cb, 2147483647) : originalSetTimeout(cb, ms, ...args))
    try {
      const dispose = fn()
      if (typeof dispose === 'function') hostCleanups.push(dispose)
    } finally {
      globalThis.setTimeout = originalSetTimeout
    }
    return () => {}
  }
  const flushHostCleanups = async () => {
    const pending = hostCleanups
    hostCleanups = []
    for (const dispose of pending) {
      try { await dispose() } catch (error) { /* scenario cleanup */ }
    }
  }
  if (scenario === 'metadata') {
    host.ctx.systemPrompt.assemble = async () => ({
      sections: Array.from({ length: 4000 }, (_, n) => ({ name: 'row:' + n, text: 'x', order: n })),
    })
  }
  const warnings = []
  const warn = console.warn
  const stringify = JSON.stringify
  let serializations = 0
  try {
    process.env.DSH_HOME = home
    if (scenario === 'changed') process.env.DSH_CONTEXT_PRESETS_PERSIST_MS = '60000'
    console.warn = (line) => warnings.push(line)
    JSON.stringify = (value, ...args) => {
      if (value?.version === 1 && value.sessions && value.global) serializations++
      return stringify(value, ...args)
    }
    apply(host.ctx)
    const migrate = scenario === 'migrate' || scenario === 'changed'
    const response = await host.call(migrate ? 'state' : 'rescan', {})
    if (!response.ok) throw new Error('catalog fixture failed: ' + scenario)
    if (scenario === 'changed') {
      writeFileSync(legacy, old.replace('"old"', '"new"'))
      process.env.DSH_CONTEXT_PRESETS_PERSIST_MS = '30'
      await flushHostCleanups()
    }
    if (scenario === 'metadata') {
      await waitForValue(() => existsSync(primary) && readFileSync(primary, 'utf8'), (text) => text && text !== saved, 'oversized catalog was not written')
      const disk = JSON.parse(readFileSync(primary, 'utf8'))
      if (response.value.capture.sections.length !== 4000 || disk.global.sections.length !== 4000) {
        throw new Error('oversized catalog lost rows')
      }
      if (warnings.some((line) => line.includes('catalog metadata exceeds budget'))) {
        throw new Error('catalog still treated metadata size as an error')
      }
    } else {
      await waitForValue(() => existsSync(primary) && readFileSync(primary, 'utf8'), (text) => text && text !== saved, 'catalog was not written: ' + scenario)
      if (serializations !== 1) throw new Error('normal catalog serialized ' + serializations + ' times')
      if (migrate && JSON.parse(readFileSync(primary, 'utf8')).global.id !== 'old') throw new Error('catalog migration did not copy the loaded source')
      if (scenario === 'migrate') {
        await waitForValue(() => existsSync(legacy + '.migrated'), Boolean, 'successful migration did not retire the legacy catalog')
        if (existsSync(legacy) || readFileSync(legacy + '.migrated', 'utf8') !== old) throw new Error('legacy catalog was not preserved')
      } else {
        if (scenario === 'changed') await waitForValue(() => warnings, (lines) => lines.some((line) => line.includes('legacy file changed')), 'changed migration source not detected')
        if (existsSync(legacy + '.migrated') || JSON.parse(readFileSync(legacy, 'utf8')).global.id !== (migrate ? 'new' : 'old')) throw new Error('unrelated legacy catalog was retired: ' + scenario)
      }
    }
  } finally {
    JSON.stringify = stringify
    console.warn = warn
    await flushHostCleanups()
    process.env.DSH_CONTEXT_PRESETS_PERSIST_MS = '30'
    process.env.DSH_HOME = testHome
  }
}
console.log('CATALOG MIGRATION + SINGLE SERIALIZATION + METADATA BUDGET OK')

const handlers = new Map()
const on = (event, fn) => { const list = handlers.get(event) || []; list.push(fn); handlers.set(event, list); return () => {} }
const emitStepStart = (target) => {
  const session = target && target.session ? target.session : target
  if (!session || typeof session.id !== 'string') return
  for (const fn of handlers.get('agent:session/event') || []) fn(session, { type: 'step/start', data: {} })
}
const agents = new Map()
const restrictedSkills = []
const restrictedTools = []
const disposedFibers = []
const shadowedContexts = []
let rpcRegistration = null
let schemaCalls = 0
let skillListCalls = 0
let preStepOptions = null
const presetStandardKey = { preset: 'standard-key' }
const presetCordisKey = { preset: 'cordis-key' }
const presetKeys = { standard: presetStandardKey, cordis: presetCordisKey }
const presetInventory = [
  {
    id: 'standard', name: 'Standard', isDefault: true,
    rows: [
      { moduleName: '@deepseek-ai/dsh-time-context', enabled: true },
      { moduleName: '@deepseek-ai/dsh-agent-instructions', enabled: true },
      { moduleName: '@deepseek-ai/dsh-tool-skill', enabled: true },
      { moduleName: '@deepseek-ai/dsh-tool-fs', enabled: true },
      { moduleName: '@deepseek-ai/dsh-tool-jobs', enabled: true },
      { moduleName: '@deepseek-ai/dsh-tool-schedule', enabled: true },
      { moduleName: '@deepseek-ai/dsh-tool-goal', enabled: true },
    ],
  },
  {
    id: 'cordis', name: 'Cordis', isDefault: false,
    rows: [
      { moduleName: '@deepseek-ai/dsh-time-context', enabled: true },
      { moduleName: '@deepseek-ai/dsh-agent-instructions', enabled: true },
    ],
  },
]
const named = (rows) => {
  const map = new Map(rows.map(([name, value]) => [name, value]))
  return {
    values: () => map.values(),
    entries: () => map.entries(),
    has: (name) => map.has(name),
    get: (name) => map.get(name),
    isEmpty: () => map.size === 0,
  }
}
const groupedSections = (rows) => new Map(rows.map(([name, value]) => [name, [{ definition: value }]]))
const globalPromptLayer = {
  sections: groupedSections([['harness:identity', { name: 'harness:identity', text: 'global identity' }]]),
  contexts: named([['working-directory:current', { name: 'working-directory:current', text: 'cwd C:/tmp' }]]),
}
const standardPromptLayer = {
  sections: groupedSections([
    ['deployment:persona-prefix', { name: 'deployment:persona-prefix', text: 'You are a coding agent powered by {{model}} model.' }],
    ['tool:read', { name: 'tool:read', text: 'Use the read tool.' }],
  ]),
  contexts: named([['harness:source', { name: 'harness:source', text: 'source text' }]]),
}
const globalToolsLayer = {
  tools: named([
    ['run_code', { name: 'run_code', description: 'run', parameters: { type: 'object' } }],
    ['office_convert', { name: 'office_convert', description: 'convert', parameters: { type: 'object' } }],
  ]),
}
const standardToolsLayer = {
  tools: named([
    ['pwsh', { name: 'pwsh', description: 'shell', parameters: { type: 'object' } }],
    ['conditional_tool', { name: 'conditional_tool', description: 'conditional', parameters: { type: 'object' } }],
  ]),
}
const agentPresetsService = {
  compositionInventory: async () => presetInventory,
  list: async () => presetInventory.map(({ rows, ...rest }) => rest),
  acquireScope: async (id) => ({ key: presetKeys[id], [Symbol.asyncDispose]: async () => {} }),
  composedPreset: (agentCtx) => {
    for (const candidate of agents.values()) if (candidate && candidate.ctx === agentCtx) return 'standard'
    return null
  },
  presetForSession: (session) => session && typeof session.id === 'string' && session.id.indexOf('session-') === 0 ? 'standard' : null,
}
const skillSummaries = (options = {}) => {
  if (options.scope === presetStandardKey) {
    return [
      { name: 'office', description: 'Create Office files', provider: 'dsh-office' },
      { name: 'dsh-doc', description: 'DeepSeek Harness docs', provider: 'dsh-doc' },
    ]
  }
  if (options.cwd === 'C:/other') return [{ name: 'dsh-doc', description: 'DeepSeek Harness docs', provider: 'dsh-doc' }]
  return [{ name: 'office', description: 'Create Office files', provider: 'dsh-office' }]
}
const ctx = {
  on,
  get(name) {
    if (name === 'skills') return { list: async (options = {}) => { skillListCalls += 1; return skillSummaries(options) } }
    if (name === 'agentPresets') return agentPresetsService
    if (name === 'agents') return { get: (id) => agents.get(id), list: () => [...agents.values()] }
    if (name === 'sessionProjections') return { getProjections: () => ({ values: { modelSelection: { next: { provider: 'cpa', model: 'stale-default' }, lastUsed: null } } }) }
    return undefined
  },
  systemPrompt: {
    layers: {
      global: globalPromptLayer,
      scoped: new Map([[presetStandardKey, standardPromptLayer]]),
      merge: () => new Map([['working-directory:current', { order: 10, required: true, text: 'cwd' }]]),
    },
    assemble: async (context = {}) => ({
      sections: context.scope
        ? [{ name: 'context:file-reference', text: 'files' }, { name: 'tool:read', text: 'Use the read tool.', order: 1100 }, { name: 'tools:sdk', text: 'sdk' }]
        : [{ name: 'harness:identity', text: 'global identity' }, { name: 'tool:read', text: 'Use the read tool.', order: 1100 }, { name: 'tools:sdk', text: 'sdk' }],
      contexts: [{ name: 'working-directory:current', text: 'cwd C:/tmp' }],
      tools: [{ name: 'run_code', description: 'run', parameters: { type: 'object' } }],
      variables: {},
    }),
  },
  effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
  inject(deps, callback) {
    callback({
      tools: { getAll: () => [], restrict: () => () => {} },
      skills: { register: (skill) => { restrictedSkills.push(skill.name); return () => {} } },
      connection: {
        rpc: {
          handle(channel, handler) {
            if (!deps.includes('webServer')) throw new Error('connection: RPC channels require a WebServer')
            rpcRegistration = { channel, handler }
            return () => Promise.resolve()
          },
        },
      },
      effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    })
  },
  tools: {
    layers: {
      global: globalToolsLayer,
      scoped: new Map([[presetStandardKey, standardToolsLayer]]),
    },
    getAll: (scope) => {
      schemaCalls += 1
      const list = [
        { name: 'run_code', description: 'run', parameters: { type: 'object' } },
        { name: 'pwsh', description: 'shell', parameters: { type: 'object' } },
        { name: 'conditional_tool', description: 'conditional', parameters: { type: 'object' } },
        { name: 'mcp__playwright__browser_click', description: 'click', parameters: { type: 'object' } },
        { name: 'mcp__codegraph__search', description: 'search', parameters: { type: 'object' } },
      ]
      if (lateToolVisible) list.push({ name: 'late_tool', description: 'late tool', parameters: { type: 'object' } })
      // Registered globally but absent from the agent preset: disabling it is
      // not an ineffective toggle.
      if (scope === undefined) list.push({ name: 'office_convert', description: 'convert', parameters: { type: 'object' } })
      return list
    },
    restrict: () => () => {},
  },
}
let lateToolVisible = false
let workspaceResolveGate = null
let skillListGate = null
let skillListGateHit = false
Object.defineProperty(ctx, 'agents', {
  configurable: true,
  get() { throw new Error('cannot get property "agents" without inject') },
})
apply(ctx)

const session = { id: 'session-test', header: { cwd: 'C:/tmp' }, seq: 0, surface: { nodes: [] }, eventAt: () => undefined, requestHeader: () => null }
const agent = {
  session,
  model: { current: () => ({ provider: 'cpa', model: 'deepseek-flash' }) },
  ctx: {
    on(event, fn, options) {
      const list = handlers.get('agent:' + event) || []
      list.push(fn)
      handlers.set('agent:' + event, list)
      if (event === 'agent/pre-step') preStepOptions = options
      return () => {}
    },
    effect(fn) { fn(); return () => {} },
    inject(deps, callback) { callback({ tools: { getAll: () => [{ name: 'run_code' }, { name: 'pwsh' }, { name: 'conditional_tool' }], restrict: ({ deny }) => { const list = deny || []; if (list.includes('run_code')) throw new Error('tools.restrict() cannot name reserved PTC program entry "run_code"; restrict the tools programs call instead'); restrictedTools.push(...list); return () => {} } }, skills: { register: (skill) => { restrictedSkills.push(skill.name); return () => {} } }, systemPrompt: { layers: { merge: () => new Map([['working-directory:current', { order: 10, required: true, text: 'cwd' }], ['harness:source', { order: 30, required: false, text: 'source', interpolate: false }], ['app:web-surface', { order: 40, required: false, text: 'web' }]]) }, context: (entry) => { shadowedContexts.push(entry); return () => {} } } }); return { dispose: async () => { disposedFibers.push(deps.join('+')) } } },
  },
}
agents.set('session-test', agent)
// A second live workspace contributes a skill the global catalog cannot see.
const otherAgent = { session: { id: 'session-other', header: { cwd: 'C:/other' } }, model: { current: () => ({ provider: 'cpa', model: 'deepseek-flash' }) }, ctx: { on() { return () => {} }, effect(fn) { fn(); return () => {} }, inject() { return { dispose: async () => {} } } } }
agents.set('session-other', otherAgent)
const baseSkillList = ctx.get('skills').list
const sessionStore = new Map()
ctx.get = (name) => {
  if (name === 'skills') return { list: async (options = {}) => {
    skillListCalls += 1
    if (skillListGate !== null) {
      const gate = skillListGate
      skillListGateHit = true
      skillListGate = null
      await gate
    }
    return skillSummaries(options)
  } }
  if (name === 'agentPresets') return agentPresetsService
  if (name === 'agents') return { get: (id) => agents.get(id), list: () => [...agents.values()] }
  if (name === 'sessions') return { get: (id) => sessionStore.get(id), list: () => [...sessionStore.values()] }
  if (name === 'workspaceRegistry') return {
    list: () => [
      { id: 'w-alpha', path: 'C:/workspace-alpha', title: 'Alpha' },
      { id: 'w-beta', path: 'C:/workspace-beta', title: 'Beta', sessionIds: ['session-registry-member'] },
    ],
    resolveByPath: async (path) => {
      const key = String(path || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
      if (key === 'c:/slow-workspace') {
        if (workspaceResolveGate === null) return undefined
        await workspaceResolveGate
        return { id: 'w-slow', path: 'C:/slow-workspace', title: 'Slow' }
      }
      if (key === 'c:/workspace-alpha') return { id: 'w-alpha', path: 'C:/workspace-alpha', title: 'Alpha' }
      if (key === 'c:/workspace-beta') return { id: 'w-beta', path: 'C:/workspace-beta', title: 'Beta' }
      return undefined
    },
  }
  if (name === 'sessionProjections') return { getProjections: (session) => ({ values: { modelSelection: session && session.id === 'session-projection'
    ? { next: { provider: 'cpa', model: 'projected-model' }, lastUsed: null }
    : { next: { provider: 'cpa', model: 'stale-default' }, lastUsed: null } } }) }
  return undefined
}
for (const fn of handlers.get('agent/created') || []) await fn({ agent, source: 'startup' })

const assembly = {
  sections: [
    { name: 'harness:identity', text: 'You are an AI agent powered by DeepSeek Harness.', order: -1000 },
    { name: 'deployment:persona-prefix', text: 'You are a coding agent powered by {{model}} model.', order: 0 },
    { name: 'tool:read', text: 'Use the read tool.', order: 1100 },
    { name: 'tools:sdk', text: 'SDK BLOCK ' + 'x'.repeat(500), order: 5000 },
  ],
  contexts: [{ name: 'working-directory:current', text: 'cwd C:/tmp' }, { name: 'harness:source', text: 'source text' }, { name: 'app:web-surface', text: 'web text' }],
  variables: { model: 'deepseek-flash' },
}
const context = { agent, scope: agent, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }
const rawWaterfall = (handlers.get('system-prompt/assemble') || [])[0]
const waterfall = async (assemblyArg, contextArg, nextArg) => {
  const result = await rawWaterfall(assemblyArg, contextArg, nextArg)
  if (contextArg && contextArg.agent) emitStepStart(contextArg.agent)
  return result
}
const schemasBefore = schemaCalls
const skillsBefore = skillListCalls
const out = await waterfall(assembly, context, async () => assembly)
if (out.sections.length !== 4) throw new Error('waterfall changed section count: ' + out.sections.length)
// The capture must be staged, not built: the waterfall may not stringify tool
// schemas or read the skill catalog.
if (schemaCalls !== schemasBefore) throw new Error('waterfall serialized tool schemas')
if (skillListCalls !== skillsBefore) throw new Error('waterfall listed skills')
console.log('LAZY CAPTURE OK')

// The global inventory unions the global layer with every live agent scope
// and every live workspace, so agent-scoped sections and workspace skills are
// not missing from the entries page.
const inventory = await call('rescan', {})
if (!inventory.ok || !inventory.value.capture) throw new Error('inventory scan missing')
const inventorySections = inventory.value.capture.sections.map((row) => row.name)
const inventorySkills = inventory.value.capture.skills.map((row) => row.name)
if (!inventorySections.includes('harness:identity') || !inventorySections.includes('context:file-reference')) {
  throw new Error('inventory lost a global or scoped section: ' + inventorySections.join(','))
}
if (!inventorySkills.includes('office') || !inventorySkills.includes('dsh-doc')) {
  throw new Error('inventory lost a workspace skill: ' + inventorySkills.join(','))
}
const inventoryDshDoc = inventory.value.capture.skills.find((row) => row.name === 'dsh-doc')
if (!inventoryDshDoc || inventoryDshDoc.origin !== 'preset' || inventoryDshDoc.provider !== 'standard') {
  throw new Error('preset skill not attributed: ' + JSON.stringify(inventoryDshDoc))
}
const inventoryToolRead = inventory.value.capture.sections.find((row) => row.name === 'tool:read')
if (!inventoryToolRead || inventoryToolRead.origin !== 'preset') throw new Error('inventory section lost preset origin: ' + JSON.stringify(inventoryToolRead))
const inventoryTime = inventory.value.capture.messages.find((row) => row.name === 'time-context')
if (!inventoryTime || inventoryTime.origin !== 'preset' || inventoryTime.provider !== 'standard') {
  throw new Error('global inventory did not advertise time-context from the preset: ' + JSON.stringify(inventory.value.capture.messages))
}
if (inventoryTime.suppressible !== true) throw new Error('time-context placeholder is not suppressible: ' + JSON.stringify(inventoryTime))
const inventoryToolGoal = inventory.value.capture.messages.find((row) => row.name === 'tool-goal')
if (!inventoryToolGoal || inventoryToolGoal.origin !== 'preset' || inventoryToolGoal.provider !== 'standard' || inventoryToolGoal.suppressible !== true) {
  throw new Error('global inventory did not advertise a switchable tool-goal from the preset: ' + JSON.stringify(inventoryToolGoal))
}
for (const kind of ['model-selection', 'action-cards', 'cordis-host-runner', 'repeat-tool-reminder', 'tmux-context', 'webhook']) {
  const row = inventory.value.capture.messages.find((item) => item.name === kind)
  if (!row || row.suppressible !== true) throw new Error('host injection is not switchable in the global inventory: ' + kind + ' ' + JSON.stringify(row))
}
for (const kind of ['runtime-context', 'tool-registry', 'compact-checkpoint']) {
  const row = inventory.value.capture.messages.find((item) => item.name === kind)
  if (!row || row.suppressible !== true) throw new Error('injection is not switchable: ' + kind + ' ' + JSON.stringify(row))
}
const inventoryRuntime = inventory.value.capture.messages.find((row) => row.name === 'runtime-context')
if (!inventoryRuntime || inventoryRuntime.origin !== 'message' || inventoryRuntime.suppressible !== true) throw new Error('global inventory lost the runtime-context kind')
console.log('INVENTORY OK', JSON.stringify({ sections: inventorySections, skills: inventorySkills, messages: inventory.value.capture.messages.map((row) => row.name + ':' + row.origin) }))
if (!rpcRegistration || rpcRegistration.channel !== '/context-presets-rpc') throw new Error('rpc channel not registered')

async function call(method, payload) {
  return rpcRegistration.handler(method, payload, new AbortController().signal, { principal: { kind: 'owner' } })
}

const state = await call('state', { session: 'session-test' })
if (!state.ok) throw new Error('state failed ' + JSON.stringify(state))
if (schemaCalls <= schemasBefore) throw new Error('panel state did not materialize the staged capture')
const capture = state.value.capture
if (!capture) throw new Error('no capture')
if (state.value.sessionPinned !== false) throw new Error('fresh session pinned before first user message')
if (capture.sections.length !== 4) throw new Error('capture sections ' + capture.sections.length)
if (!preStepOptions || preStepOptions.prepend !== true) throw new Error('pre-step listener is not prepended: ' + JSON.stringify(preStepOptions))
const sectionOrigin = (name) => capture.sections.find((row) => row.name === name)
if (sectionOrigin('harness:identity').origin !== 'builtin') throw new Error('global section lost builtin origin: ' + JSON.stringify(sectionOrigin('harness:identity')))
if (sectionOrigin('tool:read').origin !== 'preset' || sectionOrigin('tool:read').provider !== 'standard') throw new Error('preset section not attributed: ' + JSON.stringify(sectionOrigin('tool:read')))
const toolOrigin = (name) => capture.tools.find((row) => row.name === name)
if (toolOrigin('run_code').origin !== 'builtin') throw new Error('global tool lost builtin origin: ' + JSON.stringify(toolOrigin('run_code')))
if (toolOrigin('pwsh').origin !== 'preset' || toolOrigin('pwsh').provider !== 'standard') throw new Error('preset tool not attributed: ' + JSON.stringify(toolOrigin('pwsh')))
if (toolOrigin('mcp__playwright__browser_click').origin !== 'mcp') throw new Error('MCP tool lost mcp origin')
console.log('ORIGIN ATTRIBUTION OK')
const entry = await call('entry-text', { session: 'session-test', channel: 'sections', name: 'tools:sdk' })
if (!entry.value || !entry.value.text.startsWith('SDK BLOCK')) throw new Error('entry-text missing')
const fromDisk = await call('state', { session: 'session-persisted' })
if (!fromDisk.value || !fromDisk.value.capture) throw new Error('catalog v1 lost the session capture')
if (fromDisk.value.capture.id !== 'persisted-capture') throw new Error('catalog v1 capture not loaded: ' + fromDisk.value.capture.id)
if (fromDisk.value.capture.stale !== true) throw new Error('capture read from disk should be marked stale')
const persistedMessage = (name) => fromDisk.value.capture.messages.find((row) => row.name === name)
if (persistedMessage('tool-registry').suppressible !== true || persistedMessage('runtime-context').suppressible !== true) {
  throw new Error('legacy message lost its toggle: ' + JSON.stringify(fromDisk.value.capture.messages))
}
if (persistedMessage('time-context').suppressible !== true) throw new Error('legacy toggleable message lost its toggle: ' + JSON.stringify(fromDisk.value.capture.messages))
console.log('CATALOG V1 OK', JSON.stringify({ id: fromDisk.value.capture.id, stale: fromDisk.value.capture.stale }))
const broken = await call('state', { session: 'session-broken' })
if (!broken.value || !broken.value.capture) throw new Error('broken catalog entry was not normalized')
if (!broken.value.capture.totals || broken.value.capture.totals.all !== 0) throw new Error('broken capture totals not defaulted')
if (!broken.value.capture.host || broken.value.capture.host.system !== null) throw new Error('broken capture host not defaulted')
if (broken.value.capture.contexts.length !== 0 || broken.value.capture.sections.length !== 1) throw new Error('broken capture arrays not normalized')
console.log('CATALOG NORMALIZE OK', JSON.stringify({ totals: broken.value.capture.totals, host: broken.value.capture.host }))
const switched = await call('set-session', { session: 'session-test', profile: 'default' })
if (!switched.ok) throw new Error('set-session failed')
console.log(JSON.stringify({
  profiles: state.value.profiles.map((profile) => profile.id),
  captureSections: capture.sections.map((row) => row.name + ':' + row.chars + ':' + row.on),
  totals: capture.totals,
  host: capture.host,
  resolved: state.value.resolved,
}, null, 1))
console.log('OK')
// --- error envelopes must satisfy the Connection client contract ----------------
const hasDetails = (error) => error !== null && typeof error.details === 'object' && error.details !== null && !Array.isArray(error.details)
const failure = await call('save-profile', { profile: { label: 'x' } })
if (failure.ok !== false) throw new Error('missing profile id was accepted')
if (typeof failure.error.code !== 'string' || typeof failure.error.message !== 'string') throw new Error('error envelope lacks code/message')
if (!hasDetails(failure.error)) throw new Error('handler error envelope lacks a details object')
if (!failure.error.message.includes('profile id')) throw new Error('unexpected error message: ' + failure.error.message)
console.log('ERROR ENVELOPE OK')
const forbidden = await rpcRegistration.handler('state', {}, new AbortController().signal, { principal: { kind: 'guest' } })
if (forbidden.ok !== false || forbidden.error.code !== 'context-presets/forbidden') {
  throw new Error('non-owner RPC was accepted: ' + JSON.stringify(forbidden))
}
console.log('RPC OWNER GATE OK')
// --- profile apply + model binding -------------------------------------------
const profile = {
  id: 'codex', label: 'Codex', description: '',
  sections: { mode: 'except', names: ['tool:read'], replace: { 'harness:identity': 'You are Codex.' } },
  contexts: { mode: 'all', names: [], replace: {} },
  skills: { mode: 'except', names: ['office'], replace: {} },
  tools: { mode: 'all', names: [], replace: {} },
  prompt: { prefix: '', suffix: '' },
}
const saved = await call('save-profile', { profile })
if (!saved.ok) throw new Error('save-profile failed')
const bound = await call('apply', { format: 'unified', bindingsBaseRev: await bindingsRevFrom(call), bindings: [{ id: 'b1', provider: 'cpa', model: 'deepseek-flash', profile: 'codex' }, { id: 'b2', model: 'gpt-6.2-*', profile: 'codex' }, { id: 'b3', model: 'projected-model', profile: 'codex' }] })
if (!bound.ok) throw new Error('apply bindings failed')
const auto = await call('set-session', { session: 'session-test', profile: 'auto' })
if (!auto.ok) throw new Error('set-session auto failed')
const out2 = await waterfall(assembly, context, async () => assembly)
const identity = out2.sections.find((section) => section.name === 'harness:identity')
if (!identity || identity.text !== 'You are Codex.') throw new Error('identity replace failed: ' + JSON.stringify(identity))
const withdrawnRead = out2.sections.find((section) => section.name === 'tool:read')
if (!withdrawnRead || withdrawnRead.text !== '') throw new Error('tool:read was not withdrawn with empty text: ' + JSON.stringify(withdrawnRead))
const state2 = await call('state', { session: 'session-test' })
if (state2.value.capture.profileId !== 'codex') throw new Error('binding did not resolve: ' + state2.value.capture.profileId)
if (state2.value.sessionPinned !== true) throw new Error('auto refresh did not lock the session')
const entry2 = await call('entry-text', { session: 'session-test', channel: 'sections', name: 'harness:identity' })
if (entry2.value.text !== 'You are Codex.') throw new Error('entry text not effective')
if (!entry2.value.source.includes('DeepSeek')) throw new Error('source lost')
// The service lookup must go through ctx.get(): Cordis throws on undeclared
// direct property access. This also exercises the projection fallback when
// the agent exposes no current model.
const projectionSession = { id: 'session-projection', header: { cwd: 'C:/tmp' }, seq: 0, surface: { nodes: [] }, eventAt: () => undefined, requestHeader: () => null }
const projectionAgent = {
  session: projectionSession,
  model: { current: () => null },
  ctx: {
    on() { return () => {} },
    effect(fn) { fn(); return () => {} },
    inject() { return { dispose: async () => {} } },
  },
}
agents.set('session-projection', projectionAgent)
for (const fn of handlers.get('agent/created') || []) await fn({ agent: projectionAgent, source: 'startup' })
const projectionState = await call('state', { session: 'session-projection' })
if (!projectionState.ok) throw new Error('strict service state failed: ' + JSON.stringify(projectionState.error))
if (projectionState.value.currentModel !== 'projected-model') throw new Error('projection model fallback failed: ' + JSON.stringify(projectionState.value.currentModel))
if (projectionState.value.resolved !== 'codex') throw new Error('projection binding did not resolve: ' + JSON.stringify(projectionState.value.resolved))
if (projectionState.value.workspace !== 'C:/tmp') throw new Error('sessionFor strict service lookup failed: ' + JSON.stringify(projectionState.value.workspace))
console.log('STRICT SERVICE LOOKUP OK')
// --- a fresh session previews bindings, then locks on the first human turn -----
let previewModel = 'deepseek-flash'
const session2 = { id: 'session-new', header: { cwd: 'C:/tmp' }, seq: 0, surface: { nodes: [] }, eventAt: () => undefined, requestHeader: () => null }
const agent2 = {
  session: session2,
  model: { current: () => ({ provider: 'cpa', model: previewModel }) },
  ctx: {
    on(event, fn) { const list = handlers.get('agent:' + event) || []; list.push(fn); handlers.set('agent:' + event, list); return () => {} },
    effect(fn) { fn(); return () => {} },
    inject(deps, callback) { callback({ tools: { getAll: () => [{ name: 'run_code' }, { name: 'pwsh' }, { name: 'conditional_tool' }], restrict: ({ deny }) => { const list = deny || []; if (list.includes('run_code')) throw new Error('tools.restrict() cannot name reserved PTC program entry "run_code"; restrict the tools programs call instead'); restrictedTools.push(...list); return () => {} } }, skills: { register: (skill) => { restrictedSkills.push(skill.name); return () => {} } }, systemPrompt: { layers: { merge: () => new Map([['working-directory:current', { order: 10, required: true, text: 'cwd' }], ['harness:source', { order: 30, required: false, text: 'source', interpolate: false }], ['app:web-surface', { order: 40, required: false, text: 'web' }]]) }, context: (entry) => { shadowedContexts.push(entry); return () => {} } } }); return { dispose: async () => { disposedFibers.push(deps.join('+')) } } },
  },
}
agents.set('session-new', agent2)
for (const fn of handlers.get('agent/created') || []) await fn({ agent: agent2, source: 'startup' })
const fresh = await call('state', { session: 'session-new' })
if (fresh.value.sessionPinned !== false) throw new Error('new session locked at creation')
if (fresh.value.resolved !== 'codex') throw new Error('binding preview missing: ' + fresh.value.resolved)
const context2 = { agent: agent2, scope: agent2, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }
const out3 = await waterfall(assembly, context2, async () => assembly)
if (out3.sections.find((section) => section.name === 'harness:identity').text !== 'You are Codex.') throw new Error('preview profile not applied')
const previewState = await call('state', { session: 'session-new' })
if (previewState.value.sessionPinned !== false) throw new Error('assembly locked the session early')
if (!previewState.value.capture || previewState.value.capture.profileId !== 'codex') throw new Error('preview capture missing')
previewModel = 'other-model'
for (const fn of handlers.get('agent:session/event') || []) fn(session2, { type: 'model/selection', data: { provider: 'cpa', model: 'other-model' } })
const switchedPreview = await waitForValue(
  async () => (await call('state', { session: 'session-new' })).value,
  (value) => value.resolved === 'default',
  'unbound model did not preview default',
)
if (switchedPreview.sessionPinned !== false) throw new Error('model switch pinned early')
if (switchedPreview.resolved !== 'default') throw new Error('unbound model did not preview default: ' + switchedPreview.resolved)
previewModel = 'deepseek-flash'
for (const fn of handlers.get('agent:session/event') || []) fn(session2, { type: 'model/selection', data: { provider: 'cpa', model: 'deepseek-flash' } })
await waitForValue(
  async () => (await call('state', { session: 'session-new' })).value,
  (value) => value.resolved === 'codex',
  'unbound model did not return to codex',
)
const pre2 = (handlers.get('agent:agent/pre-step') || []).slice(-1)[0]
if (pre2 === undefined) throw new Error('second pre-step handler missing')
const claimed = [{ id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] }]
await rawWaterfall(assembly, context2, async () => assembly)
await pre2({ step: 1, messages: claimed, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: claimed }))
emitStepStart(session2)
const locked = await call('state', { session: 'session-new' })
if (locked.value.sessionPinned !== true) throw new Error('first human turn did not lock')
if (locked.value.sessionProfile !== 'codex') throw new Error('first human turn used wrong profile: ' + locked.value.sessionProfile)
previewModel = 'other-model'
for (const fn of handlers.get('agent:session/event') || []) fn(session2, { type: 'model/selection', data: { provider: 'cpa', model: 'other-model' } })
const autoOther = await waitForValue(
  async () => (await call('state', { session: 'session-new', selection: { provider: 'cpa', model: 'other-model' } })).value,
  (value) => value.sessionProfile === 'default',
  'auto session did not switch to default',
)
if (autoOther.sessionProfile !== 'default') throw new Error('auto session did not switch to default: ' + autoOther.sessionProfile)
previewModel = 'deepseek-flash'
for (const fn of handlers.get('agent:session/event') || []) fn(session2, { type: 'model/selection', data: { provider: 'cpa', model: 'deepseek-flash' } })
await waitForValue(
  async () => (await call('state', { session: 'session-new', selection: { provider: 'cpa', model: 'deepseek-flash' } })).value,
  (value) => value.sessionProfile === 'codex',
  'auto session did not switch back',
)
const autoBack = await call('state', { session: 'session-new', selection: { provider: 'cpa', model: 'gpt-6.2-sol' } })
if (autoBack.value.sessionProfile !== 'codex') throw new Error('auto session did not switch back: ' + autoBack.value.sessionProfile)
previewModel = 'gpt-6.2-sol'
const solState = await call('state', { session: 'session-new', selection: { provider: 'cpa', model: 'gpt-6.2-sol' } })
if (solState.value.sessionProfile !== 'codex') throw new Error('live model lost to stale projection: ' + solState.value.sessionProfile)

// --- 'state' is a pure read; 'sync-selection' is the explicit write path --------
const stateFileEarly = testHome + '/storages/context-presets/state.json'
const earlyStateDoc = await waitForValue(
  () => { try { return JSON.parse(readFileSync(stateFileEarly, 'utf8')) } catch { return null } },
  (doc) => doc && doc.sessions && doc.sessions['session-new'] && doc.sessions['session-new'].profile === 'codex',
  'state did not persist session-new',
)
if ((statSync(stateFileEarly).mode & 0o777) !== 0o600) throw new Error('state.json permissions are not 0600')
if ((statSync(testHome + '/storages/context-presets').mode & 0o777) !== 0o700) throw new Error('state directory permissions are not 0700')
const sessionsBefore = earlyStateDoc.sessions
const pureState = await call('state', { session: 'session-new', selection: { provider: 'cpa', model: 'other-model' } })
if (pureState.value.sessionProfile !== 'codex') throw new Error('state applied a selection side effect: ' + pureState.value.sessionProfile)
const sessionsAfter = JSON.parse(readFileSync(stateFileEarly, 'utf8')).sessions
if (JSON.stringify(sessionsAfter) !== JSON.stringify(sessionsBefore)) throw new Error('state mutated the session map')
for (const entry of Object.values(sessionsAfter)) {
  if (entry.snapshot) throw new Error('session still stores a full profile snapshot')
}
const syncedState = await call('sync-selection', { session: 'session-new', selection: { provider: 'cpa', model: 'other-model' } })
if (syncedState.value.sessionProfile !== 'default') throw new Error('sync-selection did not repin: ' + syncedState.value.sessionProfile)
console.log('STATE PURE OK')

// --- an explicit model switch is visible to the very next step ------------------
const stepRace = await waterfall(assembly, context2, async () => assembly)
const raceIdentity = stepRace.sections.find((section) => section.name === 'harness:identity')
if (!raceIdentity || raceIdentity.text !== 'You are Codex.') throw new Error('next step kept the previous model preset: ' + (raceIdentity && raceIdentity.text))
const afterRace = await call('state', { session: 'session-new' })
if (afterRace.value.sessionProfile !== 'codex') throw new Error('step did not repin: ' + afterRace.value.sessionProfile)
console.log('STEP RESOLVE OK')

// --- workspace bindings outrank model bindings ----------------------------------
// deepseek-flash is still bound to codex above; Alpha binds to default, so the
// workspace must win for both the pre-send preview and the pinned auto session.
const wsSession = { id: 'session-workspace', header: { cwd: 'C:/workspace-alpha/' }, seq: 0, surface: { nodes: [] }, eventAt: () => undefined }
let wsModel = 'deepseek-flash'
const wsAgent = {
  session: wsSession,
  model: { current: () => ({ provider: 'cpa', model: wsModel }) },
  ctx: {
    on(event, fn) { const list = handlers.get('agent:' + event) || []; list.push(fn); handlers.set('agent:' + event, list); return () => {} },
    effect(fn) { fn(); return () => {} },
    inject() { return { dispose: async () => {} } },
  },
}
agents.set('session-workspace', wsAgent)
for (const fn of handlers.get('agent/created') || []) await fn({ agent: wsAgent, source: 'startup' })
const wsSaved = await call('apply', { bindingsBaseRev: await bindingsRevFrom(call), workspaceBindings: [
  { id: 'w1', path: 'C:/workspace-alpha/', profile: 'default' },
  { id: 'w2', path: 'C:/workspace-beta', profile: 'codex' },
] })
if (!wsSaved.ok) throw new Error('workspace binding save failed: ' + JSON.stringify(wsSaved.error))
const wsFile = JSON.parse(readFileSync(testHome + '/storages/context-presets/state.json', 'utf8'))
if (!Array.isArray(wsFile.bindings) || wsFile.bindings[0].workspace !== 'C:/workspace-alpha' || wsFile.bindings[0].model !== '') {
  throw new Error('workspace binding did not normalize/persist: ' + JSON.stringify(wsFile.bindings))
}
if (wsFile.workspaceBindings !== undefined) throw new Error('legacy workspaceBindings leaked into state.json')
const wsPreview = await call('state', { session: 'session-workspace', selection: { provider: 'cpa', model: 'deepseek-flash' } })
if (!wsPreview.value.bindings.length || wsPreview.value.bindings.some((row) => 'invalid' in row)) throw new Error('session snapshots should not compute editor-only shadow hints')
if (wsPreview.value.workspace !== 'C:/workspace-alpha') throw new Error('session workspace not resolved: ' + wsPreview.value.workspace)
if (wsPreview.value.workspaceBinding !== 'default') throw new Error('workspace binding not resolved: ' + wsPreview.value.workspaceBinding)
if (wsPreview.value.resolved !== 'default') throw new Error('workspace binding lost to model binding: ' + wsPreview.value.resolved)
if (wsPreview.value.sessionPinned !== false) throw new Error('workspace preview pinned early')
const wsSwitch = await call('state', { session: 'session-workspace', selection: { provider: 'cpa', model: 'gpt-6.2-sol' } })
if (wsSwitch.value.resolved !== 'default') throw new Error('model switch overrode the workspace binding: ' + wsSwitch.value.resolved)
wsModel = 'other-model'
for (const fn of handlers.get('agent:session/event') || []) fn(wsSession, { type: 'model/selection', data: { provider: 'cpa', model: 'other-model' } })
const wsPreviewSwitch = await waitForValue(
  async () => (await call('state', { session: 'session-workspace', selection: { provider: 'cpa', model: 'other-model' } })).value,
  (value) => value.resolved === 'default' && value.sessionPinned === false,
  'pre-send model switch left the workspace binding',
)
if (wsPreviewSwitch.resolved !== 'default' || wsPreviewSwitch.sessionPinned !== false) {
  throw new Error('pre-send model switch left the workspace binding: ' + JSON.stringify({ resolved: wsPreviewSwitch.resolved, pinned: wsPreviewSwitch.sessionPinned }))
}
wsModel = 'deepseek-flash'
const wsPre = (handlers.get('agent:agent/pre-step') || []).slice(-1)[0]
const wsMessages = [{ id: 'ws-u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello workspace' }] }]
await rawWaterfall(assembly, { agent: wsAgent, scope: wsAgent, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => assembly)
await wsPre({ step: 1, messages: wsMessages, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: wsMessages }))
emitStepStart(wsSession)
const wsAuto = await call('state', { session: 'session-workspace', selection: { provider: 'cpa', model: 'deepseek-flash' } })
if (wsAuto.value.sessionProfile !== 'default') throw new Error('first turn ignored the workspace binding: ' + wsAuto.value.sessionProfile)
wsModel = 'other-model'
for (const fn of handlers.get('agent:session/event') || []) fn(wsSession, { type: 'model/selection', data: { provider: 'cpa', model: 'other-model' } })
const wsSync = await waitForValue(
  async () => (await call('state', { session: 'session-workspace', selection: { provider: 'cpa', model: 'other-model' } })).value,
  (value) => value.sessionProfile === 'default',
  'model switch repinned away from the workspace',
)
if (wsSync.sessionProfile !== 'default') throw new Error('model switch repinned away from the workspace: ' + wsSync.sessionProfile)
const wsManual = await call('set-session', { session: 'session-workspace', profile: 'codex', selection: { provider: 'cpa', model: 'other-model' } })
if (wsManual.value.sessionProfile !== 'codex' || wsManual.value.sessionMode !== 'manual') throw new Error('manual pick did not override the workspace binding')
const wsBack = await call('set-session', { session: 'session-workspace', profile: 'auto', selection: { provider: 'cpa', model: 'deepseek-flash' } })
if (wsBack.value.sessionProfile !== 'default') throw new Error('auto did not restore the workspace binding')
await call('apply', { bindingsBaseRev: await bindingsRevFrom(call), workspaceBindings: [{ id: 'w2', path: 'C:/workspace-beta', profile: 'codex' }] })
const wsFallback = await call('set-session', { session: 'session-workspace', profile: 'auto', selection: { provider: 'cpa', model: 'deepseek-flash' } })
if (wsFallback.value.sessionProfile !== 'codex') throw new Error('model binding did not apply without a workspace binding: ' + wsFallback.value.sessionProfile)
console.log('WORKSPACE BINDING OK')

// --- a binding added after the session was pinned still takes effect ------------
// The old implementation kept the pinned profile name until the model changed,
// so a new workspace binding looked inert. Applying bindings must re-resolve
// auto sessions immediately.
const lateSession = { id: 'session-workspace-late', header: { cwd: 'C:/workspace-late/' }, seq: 0, surface: { nodes: [] }, eventAt: () => undefined }
const lateAgent = {
  session: lateSession,
  model: { current: () => ({ provider: 'cpa', model: 'other-model' }) },
  ctx: {
    on(event, fn) { const list = handlers.get('agent:' + event) || []; list.push(fn); handlers.set('agent:' + event, list); return () => {} },
    effect(fn) { fn(); return () => {} },
    inject() { return { dispose: async () => {} } },
  },
}
agents.set('session-workspace-late', lateAgent)
for (const fn of handlers.get('agent/created') || []) await fn({ agent: lateAgent, source: 'startup' })
const latePre = (handlers.get('agent:agent/pre-step') || []).slice(-1)[0]
const lateMessages = [{ id: 'late-u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello late workspace' }] }]
await rawWaterfall(assembly, { agent: lateAgent, scope: lateAgent, modelSelection: { provider: 'cpa', model: 'other-model' } }, async () => assembly)
await latePre({ step: 1, messages: lateMessages, modelSelection: { provider: 'cpa', model: 'other-model' } }, async () => ({ kind: 'enter', messages: lateMessages }))
emitStepStart(lateSession)
const lateBefore = await call('state', { session: 'session-workspace-late', selection: { provider: 'cpa', model: 'other-model' } })
if (lateBefore.value.sessionProfile !== 'default') throw new Error('late session did not start on the default: ' + lateBefore.value.sessionProfile)
const liveBindings = (await call('state', {})).value.bindings.map((binding) => ({ id: binding.id, workspace: binding.workspace, model: binding.model, profile: binding.profile }))
liveBindings.push({ id: 'wlate', workspace: 'C:/workspace-late', model: '', profile: 'codex' })
const lateSaved = await call('apply', { format: 'unified', bindingsBaseRev: await bindingsRevFrom(call), bindings: liveBindings })
if (!lateSaved.ok) throw new Error('late binding save failed: ' + JSON.stringify(lateSaved.error))
const lateAfter = await call('state', { session: 'session-workspace-late', selection: { provider: 'cpa', model: 'other-model' } })
if (lateAfter.value.sessionProfile !== 'codex') throw new Error('new binding did not repin an existing auto session: ' + lateAfter.value.sessionProfile)
const lateDoc = JSON.parse(readFileSync(stateFileEarly, 'utf8'))
if (!lateDoc.sessions['session-workspace-late'] || lateDoc.sessions['session-workspace-late'].profile !== 'codex') throw new Error('late binding was not persisted for the session')
console.log('LATE WORKSPACE BINDING OK', JSON.stringify(lateAfter.value.resolved))
// Two panels editing the same table: submissions are accepted in order
// instead of rejecting a draft based on an older snapshot.
const conflictRows = (await call('state', {})).value.bindings.map((binding) => ({ id: binding.id, workspace: binding.workspace, model: binding.model, profile: binding.profile }))
const conflictA = await call('apply', {
  format: 'unified',
  bindings: [...conflictRows, { id: 'conflict-a', workspace: '', model: 'panel-a', profile: 'codex' }],
})
if (!conflictA.ok) throw new Error('first panel binding save failed: ' + JSON.stringify(conflictA.error))
const conflictB = await call('apply', { format: 'unified', bindings: conflictRows })
if (!conflictB.ok) throw new Error('second panel binding save failed: ' + JSON.stringify(conflictB.error))
const missingBase = await call('apply', { format: 'unified', bindings: conflictRows })
if (!missingBase.ok) throw new Error('binding submission without baseline failed: ' + JSON.stringify(missingBase.error))
const conflictAfter = await call('state', {})
if (conflictAfter.value.bindings.some((binding) => binding.id === 'conflict-a')) {
  throw new Error('last binding submission did not replace the table')
}
console.log('BINDING LAST-WRITE OK')

// --- the session store is a fallback when the agent registry misses a live id ---
// A plugin reload can leave the agent registry scoped differently; the session
// store still carries the header (and cwd), so workspace binding must resolve.
const registryFallbackId = 'session-sessions-fallback'
sessionStore.set(registryFallbackId, { id: registryFallbackId, header: { cwd: 'C:/workspace-late' }, surface: { nodes: [] }, eventAt: () => undefined })
const fallbackSnapshot = await call('state', { session: registryFallbackId, selection: { provider: 'cpa', model: 'other-model' } })
if (fallbackSnapshot.value.workspace !== 'C:/workspace-late') throw new Error('session-store fallback did not resolve the workspace: ' + fallbackSnapshot.value.workspace)
if (fallbackSnapshot.value.resolved !== 'codex') throw new Error('session-store fallback lost the workspace binding: ' + fallbackSnapshot.value.resolved)
console.log('SESSION STORE WORKSPACE FALLBACK OK', JSON.stringify({ workspace: fallbackSnapshot.value.workspace, resolved: fallbackSnapshot.value.resolved }))

// Even without any session object, workspace-registry membership by session id
// is enough to resolve the workspace binding (the host indexes session cwds).
const registryMemberSnapshot = await call('state', { session: 'session-registry-member', selection: { provider: 'cpa', model: 'other-model' } })
if (registryMemberSnapshot.value.workspace !== 'C:/workspace-beta') throw new Error('registry membership fallback did not resolve the workspace: ' + registryMemberSnapshot.value.workspace)
if (registryMemberSnapshot.value.resolved !== 'codex') throw new Error('registry membership fallback lost the workspace binding: ' + registryMemberSnapshot.value.resolved)
console.log('REGISTRY MEMBERSHIP FALLBACK OK', JSON.stringify({ workspace: registryMemberSnapshot.value.workspace, resolved: registryMemberSnapshot.value.resolved }))




// --- a fresh subagent inherits the parent session's preset ---------------------
// DSH records parentSession for a spawned child too (isSeeded stays false), so
// delegation follows the same rule as a subagent fork instead of keeping only
// the delegation composition.
sessionStore.set('subagent-parent', {
  id: 'subagent-parent',
  header: { id: 'subagent-parent', cwd: 'C:/tmp', isSeeded: false },
  surface: { nodes: [] },
  eventAt: () => undefined,
})
await call('set-session', { session: 'subagent-parent', profile: 'codex' })
const freshSubSession = {
  id: 'session-sub-fresh',
  header: { id: 'session-sub-fresh', cwd: 'C:/tmp', origin: 'subagent', isSeeded: false, parentSession: 'subagent-parent' },
  surface: { nodes: [] },
  eventAt: () => undefined,
}
sessionStore.set('session-sub-fresh', freshSubSession)
const freshSubAgent = {
  session: freshSubSession,
  model: { current: () => ({ provider: 'cpa', model: 'deepseek-flash' }) },
  ctx: { on() { return () => {} }, effect(fn) { fn(); return () => {} }, inject() { return { dispose: async () => {} } } },
}
for (const fn of handlers.get('agent/created') || []) await fn({ agent: freshSubAgent, source: 'startup' })
const freshSubState = JSON.parse(readFileSync(stateFileEarly, 'utf8'))
if (freshSubState.sessions['session-sub-fresh']?.profile !== 'codex') throw new Error('fresh subagent did not inherit the parent profile: ' + JSON.stringify(freshSubState.sessions['session-sub-fresh']))
if (freshSubState.sessions['session-sub-fresh']?.mode !== 'manual') throw new Error('fresh subagent did not inherit the manual mode')
const freshSubOut = await waterfall(assembly, { agent: freshSubAgent, scope: freshSubAgent, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => assembly)
if (freshSubOut === assembly) throw new Error('fresh subagent assemble was skipped')
console.log('FRESH SUBAGENT INHERITANCE OK')

// A parentless subagent has no main session to follow; keep its delegation
// composition instead of resolving a host binding for it.
const orphanSubSession = { id: 'session-sub-orphan', header: { id: 'session-sub-orphan', cwd: 'C:/tmp', origin: 'subagent', isSeeded: false }, surface: { nodes: [] }, eventAt: () => undefined }
sessionStore.set('session-sub-orphan', orphanSubSession)
const orphanSubAgent = { ...freshSubAgent, session: orphanSubSession }
for (const fn of handlers.get('agent/created') || []) await fn({ agent: orphanSubAgent, source: 'startup' })
const orphanSubOut = await waterfall(assembly, { agent: orphanSubAgent, scope: orphanSubAgent, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => assembly)
if (orphanSubOut !== assembly) throw new Error('parentless subagent assembly was modified')
if (JSON.parse(readFileSync(stateFileEarly, 'utf8')).sessions['session-sub-orphan']) throw new Error('parentless subagent took a session slot')
console.log('PARENTLESS SUBAGENT SKIP OK')

// --- a normal fork inherits the source session's preset ------------------------
// Normal forks have no parentSession in the header, so the plugin compares the
// copied event prefix with the live sessions. A unique unseeded source wins.
const forkPrefix = [
  { type: 'permission/preset', seq: 0, time: 1, data: { preset: 'danger-full-access' } },
  { type: 'user/message', seq: 1, time: 2, data: { id: 'fork-source-message', source: { kind: 'user' } } },
]
const forkSourceSession = {
  id: 'fork-source',
  header: { id: 'fork-source', cwd: 'C:/tmp', isSeeded: false },
  surface: { nodes: [] },
  eventAt: () => undefined,
  inheritedEventCount: 0,
  snapshotEvents: (from = 0, to = forkPrefix.length) => forkPrefix.slice(from, to),
}
const forkChildSession = {
  id: 'fork-child',
  header: { id: 'fork-child', cwd: 'C:/tmp', isSeeded: true },
  surface: { nodes: [] },
  eventAt: () => undefined,
  inheritedEventCount: forkPrefix.length,
  snapshotEvents: (from = 0, to = forkPrefix.length) => forkPrefix.slice(from, to),
}
sessionStore.set('fork-source', forkSourceSession)
sessionStore.set('fork-child', forkChildSession)
await call('set-session', { session: 'fork-source', profile: 'codex' })
const forkChildAgent = {
  session: forkChildSession,
  model: { current: () => ({ provider: 'cpa', model: 'deepseek-flash' }) },
  ctx: { on() { return () => {} }, effect(fn) { fn(); return () => {} }, inject() { return { dispose: async () => {} } } },
}
for (const fn of handlers.get('agent/created') || []) await fn({ agent: forkChildAgent, source: 'startup' })
const forkState = JSON.parse(readFileSync(stateFileEarly, 'utf8'))
if (forkState.sessions['fork-child']?.profile !== 'codex') throw new Error('normal fork did not inherit the source profile: ' + JSON.stringify(forkState.sessions['fork-child']))
if (forkState.sessions['fork-child']?.mode !== 'manual') throw new Error('normal fork did not inherit the manual mode')
const forkOut = await waterfall(assembly, { agent: forkChildAgent, scope: forkChildAgent, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => assembly)
if (forkOut === assembly) throw new Error('normal fork assemble was skipped')
console.log('NORMAL FORK INHERITANCE OK')

const rpcInherit = await call('inherit-session', { parent: 'fork-source', child: 'fork-child-rpc' })
if (!rpcInherit.ok || rpcInherit.value.profile !== 'codex') throw new Error('inherit-session RPC did not copy the parent: ' + JSON.stringify(rpcInherit))
const rpcInheritState = JSON.parse(readFileSync(stateFileEarly, 'utf8'))
if (rpcInheritState.sessions['fork-child-rpc']?.profile !== 'codex') throw new Error('inherit-session RPC did not persist the child pin')
console.log('FORK RPC INHERITANCE OK')

// A resume / plugin reload must not overwrite a fork's own later manual choice.
const resumedForkSession = { ...forkChildSession, id: 'fork-child-resumed' }
sessionStore.set('fork-child-resumed', resumedForkSession)
const debugResumePin = await call('set-session', { session: 'fork-child-resumed', profile: 'default' })
if (!debugResumePin.ok) throw new Error('fork resume pin setup failed: ' + JSON.stringify(debugResumePin.error))
const resumedForkAgent = { ...forkChildAgent, session: resumedForkSession }
for (const fn of handlers.get('agent/created') || []) await fn({ agent: resumedForkAgent, source: 'resume' })
const resumedForkState = JSON.parse(readFileSync(stateFileEarly, 'utf8'))
if (resumedForkState.sessions['fork-child-resumed']?.profile !== 'default') throw new Error('resume overwrote the fork manual choice')
if (resumedForkState.sessions['fork-child-resumed']?.mode !== 'manual') throw new Error('resume changed the fork mode')
// A seeded child with no recorded choice (a fork from before this fix, or a
// restored state) can still inherit its parent on resume.
const resumedEmptySession = { ...forkChildSession, id: 'fork-child-resumed-empty' }
sessionStore.set('fork-child-resumed-empty', resumedEmptySession)
const resumedEmptyAgent = { ...forkChildAgent, session: resumedEmptySession }
for (const fn of handlers.get('agent/created') || []) await fn({ agent: resumedEmptyAgent, source: 'resume' })
const resumedEmptyState = JSON.parse(readFileSync(stateFileEarly, 'utf8'))
if (resumedEmptyState.sessions['fork-child-resumed-empty']?.profile !== 'codex') throw new Error('resume did not repair a fork with no recorded choice')
console.log('FORK RESUME NO REINHERIT OK')

// --- a seeded subagent fork inherits the parent session's preset --------------
await call('set-session', { session: 'fork-parent-sub', profile: 'codex' })
const subForkSession = {
  id: 'fork-sub',
  header: { id: 'fork-sub', cwd: 'C:/tmp', origin: 'subagent', isSeeded: true, parentSession: 'fork-parent-sub' },
  surface: { nodes: [] },
  eventAt: () => undefined,
}
const subForkAgent = {
  session: subForkSession,
  model: { current: () => ({ provider: 'cpa', model: 'deepseek-flash' }) },
  ctx: { on() { return () => {} }, effect(fn) { fn(); return () => {} }, inject() { return { dispose: async () => {} } } },
}
for (const fn of handlers.get('agent/created') || []) await fn({ agent: subForkAgent, source: 'startup' })
const subForkState = JSON.parse(readFileSync(stateFileEarly, 'utf8'))
if (subForkState.sessions['fork-sub']?.profile !== 'codex') throw new Error('seeded subagent fork did not inherit the parent profile: ' + JSON.stringify(subForkState.sessions['fork-sub']))
if (subForkState.sessions['fork-sub']?.mode !== 'manual') throw new Error('seeded subagent fork did not inherit the manual mode')
const subForkOut = await waterfall(assembly, { agent: subForkAgent, scope: subForkAgent, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => assembly)
if (subForkOut === assembly) throw new Error('seeded subagent fork assemble was skipped')
console.log('SUBAGENT FORK INHERITANCE OK')

// --- global rescan ------------------------------------------------------------
const scan = await call('rescan', {})
if (!scan.value.capture || scan.value.capture.scope !== 'global') throw new Error('rescan failed')
const scanNames = scan.value.capture.sections.map((row) => row.name)
if (!scanNames.includes('harness:identity') || !scanNames.includes('context:file-reference')) throw new Error('rescan sections ' + scanNames.join(','))
const afterScan = await call('state', { session: 'session-test' })
if (!afterScan.value.capture || afterScan.value.capture.scope !== 'session') throw new Error('rescan replaced the session capture')

// --- mid-session messages and skills ------------------------------------------
const pre = (handlers.get('agent:agent/pre-step') || [])[0]
if (pre === undefined) throw new Error('pre-step handler missing')
await rawWaterfall(assembly, context, async () => assembly)
await pre({ step: 2, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({
  messages: [
    { source: { kind: 'skill-catalog' }, content: [{ type: 'text', text: '- office: office skills' }] },
    { source: { kind: 'runtime-context' }, content: 'cwd C:/tmp' },
    { source: { kind: 'time-context' }, content: 'Time sampled while preparing turn 2, step 1: now' },
    { source: { kind: 'agent-instructions' }, content: 'workspace instructions' },
  ],
}))
emitStepStart(session)
const after = await waitForValue(
  async () => await call('state', { session: 'session-test' }),
  (response) => {
    const messages = response.value && response.value.capture ? response.value.capture.messages : null
    return Array.isArray(messages)
      && messages.some((row) => row.name === 'time-context')
      && messages.some((row) => row.name === 'agent-instructions')
      && messages.some((row) => row.name === 'skill-catalog')
      && messages.some((row) => row.name === 'runtime-context')
  },
  'messages not captured',
)
const cat = after.value.capture
if (!cat.messages || cat.messages.length < 4) throw new Error('messages not captured: ' + (cat.messages || []).length)
const messageOrigin = (name) => cat.messages.find((row) => row.name === name)
if (messageOrigin('time-context').origin !== 'preset' || messageOrigin('time-context').provider !== 'standard') {
  throw new Error('time-context not attributed to the preset: ' + JSON.stringify(messageOrigin('time-context')))
}
if (messageOrigin('agent-instructions').origin !== 'preset' || messageOrigin('agent-instructions').provider !== 'standard') {
  throw new Error('agent-instructions not attributed to the preset: ' + JSON.stringify(messageOrigin('agent-instructions')))
}
if (messageOrigin('skill-catalog').origin !== 'preset' || messageOrigin('skill-catalog').provider !== 'standard') {
  throw new Error('skill-catalog not attributed to the preset: ' + JSON.stringify(messageOrigin('skill-catalog')))
}
if (messageOrigin('runtime-context').origin !== 'message') throw new Error('runtime-context changed origin: ' + JSON.stringify(messageOrigin('runtime-context')))
if (!cat.skills || cat.skills.length < 1) throw new Error('skills not captured')
if (cat.skills.find((skill) => skill.name === 'office').on !== false) throw new Error('skill toggle not reflected in capture')
if (restrictedSkills.indexOf('office') < 0) throw new Error('skill shadow not registered')
if (!cat.sections.every((row) => row.origin && row.provider)) throw new Error('origin missing')
console.log('MID OK', JSON.stringify({ messages: cat.messages.map((m) => m.name), skills: cat.skills.map((s) => s.name), group: cat.sections.map((s) => s.group) }))

// The global catalog lists injection kinds, not conversation bodies.
const midScan = await call('rescan', {})
const midGlobalMessages = midScan.value.capture.messages || []
if (midGlobalMessages.some((row) => row.preview !== '')) throw new Error('global catalog stored a session message body')
const midGlobalNames = midGlobalMessages.map((row) => row.name)
if (!midGlobalNames.includes('runtime-context')) throw new Error('global catalog lost a message kind')
if (!midGlobalNames.includes('time-context')) throw new Error('global catalog lost time-context: ' + midGlobalNames.join(','))
const midGlobalTime = midGlobalMessages.find((row) => row.name === 'time-context')
if (!midGlobalTime || midGlobalTime.origin !== 'preset' || midGlobalTime.provider !== 'standard') {
  throw new Error('global time-context lost preset origin: ' + JSON.stringify(midGlobalTime))
}
// A step with no injected messages clears the previous step instead of
// leaving stale rows in the session capture.
await rawWaterfall(assembly, context, async () => assembly)
await pre({ step: 3, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: [] }))
emitStepStart(session)
const clearedMessages = await call('state', { session: 'session-test' })
if (!clearedMessages.value.capture || clearedMessages.value.capture.messages.length !== 0) throw new Error('stale messages survived an empty step')
// A developer tool-registry note is appended directly to the session rather
// than returned by pre-step; the session observer must still pick it up.
for (const fn of handlers.get('agent:session/event') || []) {
  fn(session, { type: 'developer/message', data: { turn: 3, step: 1, message: { source: { kind: 'tool-registry' }, content: 'tool list changed' } } })
}
const observed = await call('state', { session: 'session-test' })
const observedRow = observed.value.capture.messages.find((row) => row.name === 'tool-registry')
if (!observedRow || observedRow.origin !== 'message' || observedRow.suppressible !== true) throw new Error('direct developer message not captured: ' + JSON.stringify(observed.value.capture.messages))
console.log('MESSAGE CAPTURE GUARD OK')

// --- a preset can disable preset-declared and host-plane session injections ---
const noTime = {
  id: 'no-time-context', label: 'No time context', description: '',
  sections: { mode: 'all', names: [], replace: {} },
  contexts: { mode: 'all', names: [], replace: {} },
  skills: { mode: 'all', names: [], replace: {} },
  tools: { mode: 'all', names: [], replace: {} },
  messages: { mode: 'except', names: ['time-context', 'model-selection', 'cordis-host-runner', 'tool-goal'], replace: {} },
  prompt: { prefix: '', suffix: '' },
}
if (!(await call('save-profile', { profile: noTime })).ok) throw new Error('no-time-context profile save failed')
if (!(await call('set-session', { session: 'session-test', profile: 'no-time-context' })).ok) throw new Error('no-time-context pin failed')
const injected = [
  { source: { kind: 'time-context' }, content: 'Time sampled while preparing turn 2, step 2: later' },
  { source: { kind: 'model-selection' }, content: 'model changed' },
  { source: { kind: 'cordis-host-runner' }, content: 'plugin run settled' },
  { source: { kind: 'tool-goal' }, content: 'goal wrap-up notice' },
  { source: { kind: 'third-party-context' }, content: 'unknown plugin context' },
  { source: { kind: 'agent-instructions' }, content: 'workspace instructions' },
  { source: { kind: 'runtime-context' }, content: 'cwd C:/tmp' },
]
await rawWaterfall(assembly, context, async () => assembly)
const filteredDecision = await pre({ step: 4, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: injected }))
emitStepStart(session)
if (!filteredDecision || !Array.isArray(filteredDecision.messages)) throw new Error('pre-step decision lost')
if (filteredDecision.messages.some((message) => message.source.kind === 'time-context')) throw new Error('disabled time-context survived the pre-step decision')
for (const kind of ['model-selection', 'cordis-host-runner', 'tool-goal']) {
  if (filteredDecision.messages.some((message) => message.source.kind === kind)) throw new Error('disabled host injection survived the pre-step decision: ' + kind)
}
if (!filteredDecision.messages.some((message) => message.source.kind === 'agent-instructions')) throw new Error('unrelated injection was dropped with time-context')
if (!filteredDecision.messages.some((message) => message.source.kind === 'third-party-context')) throw new Error('unknown third-party injection was dropped')
if (!filteredDecision.messages.some((message) => message.source.kind === 'runtime-context')) throw new Error('runtime-context was dropped from the decision')
const suppressed = await call('state', { session: 'session-test' })
const suppressedTime = suppressed.value.capture.messages.find((row) => row.name === 'time-context')
if (!suppressedTime || suppressedTime.on !== false || suppressedTime.blocked !== true || suppressedTime.suppressible !== true) {
  throw new Error('disabled time-context not recorded as off: ' + JSON.stringify(suppressed.value.capture.messages))
}
for (const kind of ['model-selection', 'cordis-host-runner', 'tool-goal']) {
  const row = suppressed.value.capture.messages.find((item) => item.name === kind)
  if (!row || row.on !== false || row.blocked !== true || row.suppressible !== true) {
    throw new Error('disabled host injection not recorded as off: ' + kind + ' ' + JSON.stringify(row))
  }
}
const suppressedGoal = suppressed.value.capture.messages.find((row) => row.name === 'tool-goal')
if (!suppressedGoal || suppressedGoal.origin !== 'preset' || suppressedGoal.provider !== 'standard') {
  throw new Error('tool-goal lost its preset origin in the capture: ' + JSON.stringify(suppressedGoal))
}
const unknownInjected = suppressed.value.capture.messages.find((row) => row.name === 'third-party-context')
if (!unknownInjected || unknownInjected.suppressible !== true || unknownInjected.on !== true) {
  throw new Error('unknown pre-step injection did not become switchable: ' + JSON.stringify(unknownInjected))
}
const keptInstructions = suppressed.value.capture.messages.find((row) => row.name === 'agent-instructions')
if (!keptInstructions || keptInstructions.on !== true || keptInstructions.suppressible !== true) throw new Error('agent-instructions lost its toggle state')
const keptRuntime = suppressed.value.capture.messages.find((row) => row.name === 'runtime-context')
if (!keptRuntime || keptRuntime.on !== true || keptRuntime.suppressible !== true) throw new Error('runtime-context should stay toggleable')
console.log('TIME CONTEXT TOGGLE OK')

// --- a busy state lock must not leave a new session without listeners or preset ---
const lockParentProfile = {
  ...profile,
  id: 'lock-parent-profile',
  label: 'Lock parent profile',
  sections: { mode: 'all', names: [], replace: { 'harness:identity': 'LOCKED PARENT' } },
  messages: { mode: 'except', names: ['time-context'], replace: {} },
}
if (!(await call('save-profile', { profile: lockParentProfile })).ok) throw new Error('lock parent profile save failed')
await call('set-session', { session: 'lock-parent', profile: 'lock-parent-profile' })
const attachLockPath = testHome + '/storages/context-presets/state.json.lock'
writeFileSync(attachLockPath, 'held-by-other-writer')
const attachWarnings = []
const originalAttachWarn = console.warn
console.warn = (...args) => { attachWarnings.push(args.map((part) => String(part)).join(' ')) }
try {
  const attachLockSession = {
    id: 'session-attach-locked',
    header: { id: 'session-attach-locked', cwd: 'C:/tmp', origin: 'subagent', isSeeded: false, parentSession: 'lock-parent' },
    surface: { nodes: [] },
    eventAt: () => undefined,
  }
  const attachLockAgent = {
    session: attachLockSession,
    model: { current: () => ({ provider: 'cpa', model: 'deepseek-flash' }) },
    ctx: {
      on(event, fn) { const list = handlers.get('agent:' + event) || []; list.push(fn); handlers.set('agent:' + event, list); return () => {} },
      effect(fn) { fn(); return () => {} },
      inject() { return { dispose: async () => {} } },
    },
  }
  agents.set('session-attach-locked', attachLockAgent)
  for (const fn of handlers.get('agent/created') || []) await fn({ agent: attachLockAgent, source: 'startup' })
  const lockedAssembly = await rawWaterfall(assembly, { agent: attachLockAgent, scope: attachLockAgent, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => assembly)
  const lockedIdentity = lockedAssembly.sections.find((section) => section.name === 'harness:identity')
  if (!lockedIdentity || lockedIdentity.text !== 'LOCKED PARENT') {
    throw new Error('busy-lock assembly did not use the inherited read-only parent profile: ' + JSON.stringify(lockedIdentity))
  }
  const lockedPre = (handlers.get('agent:agent/pre-step') || []).slice(-1)[0]
  const lockedSecretBody = 'locked-user-body-secret-9f3c'
  const lockedDecision = await lockedPre({ step: 1, messages: [{ id: 'locked-u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: lockedSecretBody }] }], modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({
    kind: 'enter',
    messages: [
      { source: { kind: 'time-context' }, content: 'now' },
      { source: { kind: 'agent-instructions' }, content: 'keep me' },
    ],
  }))
  if (!lockedDecision || !Array.isArray(lockedDecision.messages)) throw new Error('locked attach lost its pre-step handler')
  if (lockedDecision.messages.some((message) => message.source.kind === 'time-context')) {
    throw new Error('busy-lock attach did not filter with the parent read-only profile')
  }
  if (!lockedDecision.messages.some((message) => message.source.kind === 'agent-instructions')) {
    throw new Error('busy-lock attach lost unrelated messages')
  }
  if (!attachWarnings.some((line) => line.includes('[context-presets]') && line.includes('session inheritance persistence failed')
    && line.includes('session=session-attach-locked') && line.includes('parent=lock-parent')
    && line.includes('model=deepseek-flash') && line.includes('provider=cpa')
    && line.includes('context-presets/lock-busy'))) {
    throw new Error('session failure log lacks reproduction context: ' + JSON.stringify(attachWarnings))
  }
  if (attachWarnings.some((line) => line.includes(lockedSecretBody))) {
    throw new Error('failure log leaked conversation content: ' + JSON.stringify(attachWarnings))
  }
  if (readFileSync(attachLockPath, 'utf8') !== 'held-by-other-writer') throw new Error('busy-lock attach removed another writer lock')
  const unpinnedSession = {
    id: 'session-attach-unpinned',
    header: { id: 'session-attach-unpinned', cwd: 'C:/tmp', origin: 'subagent', isSeeded: false, parentSession: 'lock-parent' },
    surface: { nodes: [] },
    eventAt: () => undefined,
  }
  const unpinnedAgent = {
    session: unpinnedSession,
    model: { current: () => ({ provider: 'cpa', model: 'deepseek-flash' }) },
    ctx: {
      on(event, fn) { const list = handlers.get('agent:' + event) || []; list.push(fn); handlers.set('agent:' + event, list); return () => {} },
      effect(fn) { fn(); return () => {} },
      inject() { return { dispose: async () => {} } },
    },
  }
  agents.set('session-attach-unpinned', unpinnedAgent)
  for (const fn of handlers.get('agent/created') || []) await fn({ agent: unpinnedAgent, source: 'startup' })
  await rawWaterfall(assembly, { agent: unpinnedAgent, scope: unpinnedAgent, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => assembly)
  // Another instance pins the child manually while this instance still cannot
  // take the lock; the retry must not overwrite that pin.
  const externalDoc = JSON.parse(readFileSync(testHome + '/storages/context-presets/state.json', 'utf8'))
  externalDoc.sessions['session-attach-unpinned'] = { profile: 'default', mode: 'manual', at: Date.now() }
  writeFileSync(testHome + '/storages/context-presets/state.json', JSON.stringify(externalDoc, null, 2) + '\n')
  rmSync(attachLockPath, { force: true })
  await rawWaterfall(assembly, { agent: attachLockAgent, scope: attachLockAgent, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => assembly)
  const inheritedDoc = JSON.parse(readFileSync(testHome + '/storages/context-presets/state.json', 'utf8'))
  const inheritedEntry = inheritedDoc.sessions['session-attach-locked']
  if (!inheritedEntry || inheritedEntry.profile !== 'lock-parent-profile' || inheritedEntry.mode !== 'manual') {
    throw new Error('busy-lock child was not inherited as a manual parent pin once the lock cleared: ' + JSON.stringify(inheritedEntry))
  }
  await rawWaterfall(assembly, { agent: unpinnedAgent, scope: unpinnedAgent, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => assembly)
  const unpinnedDoc = JSON.parse(readFileSync(testHome + '/storages/context-presets/state.json', 'utf8'))
  const unpinnedEntry = unpinnedDoc.sessions['session-attach-unpinned']
  if (!unpinnedEntry || unpinnedEntry.profile !== 'default' || unpinnedEntry.mode !== 'manual') {
    throw new Error('pending inheritance retry overwrote another instance manual pin: ' + JSON.stringify(unpinnedEntry))
  }
} finally {
  console.warn = originalAttachWarn
  rmSync(attachLockPath, { force: true })
}
console.log('LOCK BUSY ATTACH OK')

// --- a snapshot taken across awaits must not mix old state with a new revision ---
const raceSession = { id: 'session-race-snap', header: { id: 'session-race-snap', cwd: 'C:/slow-workspace' }, surface: { nodes: [] }, eventAt: () => undefined }
sessionStore.set(raceSession.id, raceSession)
let releaseWorkspaceResolve = null
workspaceResolveGate = new Promise((resolve) => { releaseWorkspaceResolve = resolve })
// Start the snapshot first; its workspace resolution awaits the gate.
const raceSnapshotPromise = call('state', { session: raceSession.id, selection: { provider: 'cpa', model: 'deepseek-flash' } })
await new Promise((resolve) => setTimeout(resolve, 0))
// The gate only resolves when we release it below; mutate state while blocked.
const defaultBeforeRace = (await call('state', {})).value.defaultProfile
const raceProfile = { ...profile, id: 'race-profile', label: 'Race profile' }
const raceSaved = await call('save-profile', { profile: raceProfile })
if (!raceSaved.ok) throw new Error('race profile save failed: ' + JSON.stringify(raceSaved.error))
const raceDefault = await call('set-default', { id: 'race-profile' })
if (!raceDefault.ok) throw new Error('race default set failed: ' + JSON.stringify(raceDefault.error))
// Release the snapshot's workspace await now.
const release = releaseWorkspaceResolve
release()
const racedState = await raceSnapshotPromise
workspaceResolveGate = null
if (!racedState.ok) throw new Error('raced snapshot failed: ' + JSON.stringify(racedState.error))
if (racedState.value.defaultProfile !== 'race-profile'
  || !racedState.value.profiles.some((entry) => entry.id === 'race-profile')
  || !racedState.value.profiles.some((entry) => entry.id === racedState.value.resolved)) {
  throw new Error('snapshot mixed state from different revisions: ' + JSON.stringify({ defaultProfile: racedState.value.defaultProfile, resolved: racedState.value.resolved, ids: racedState.value.profiles.map((entry) => entry.id) }))
}
const racedUnchanged = await call('state', { session: raceSession.id, knownRev: racedState.value.rev })
if (racedUnchanged.value.unchanged !== true) {
  throw new Error('snapshot revision was not the current state revision: ' + JSON.stringify(racedUnchanged.value))
}
await call('set-default', { id: defaultBeforeRace })
console.log('STATE SNAPSHOT RACE OK')

// --- snapshot revision must belong to the capture it returns -----------------
const captureRaceSession = {
  id: 'session-capture-rev-race',
  header: { id: 'session-capture-rev-race', cwd: 'C:/slow-workspace' },
  surface: { nodes: [] },
  eventAt: () => undefined,
  requestHeader: () => null,
}
let captureRaceModel = 'cap-a'
const captureRaceAgent = {
  session: captureRaceSession,
  model: { current: () => ({ provider: 'cpa', model: captureRaceModel }) },
  ctx: {
    on(event, fn) { const list = handlers.get('agent:' + event) || []; list.push(fn); handlers.set('agent:' + event, list); return () => {} },
    effect(fn) { fn(); return () => {} },
    inject() { return { dispose: async () => {} } },
  },
}
agents.set(captureRaceSession.id, captureRaceAgent)
await call('rescan', {})
for (const fn of handlers.get('agent/created') || []) await fn({ agent: captureRaceAgent, source: 'startup' })
const captureRacePin = await call('set-session', { session: captureRaceSession.id, profile: 'codex' })
if (!captureRacePin.ok) throw new Error('capture race pin failed: ' + JSON.stringify(captureRacePin.error))
await rawWaterfall(assembly, { agent: captureRaceAgent, scope: captureRaceAgent, modelSelection: { provider: 'cpa', model: 'cap-a' } }, async () => assembly)
emitStepStart(captureRaceSession)
let releaseCaptureRaceWorkspace = null
workspaceResolveGate = new Promise((resolve) => { releaseCaptureRaceWorkspace = resolve })
const captureRaceStatePromise = call('state', { session: captureRaceSession.id })
await new Promise((resolve) => setTimeout(resolve, 0))
captureRaceModel = 'cap-b'
await rawWaterfall(assembly, { agent: captureRaceAgent, scope: captureRaceAgent, modelSelection: { provider: 'cpa', model: 'cap-b' } }, async () => assembly)
emitStepStart(captureRaceSession)
const releaseCaptureRace = releaseCaptureRaceWorkspace
workspaceResolveGate = null
releaseCaptureRace()
const captureRaceState = await captureRaceStatePromise
if (!captureRaceState.ok || !captureRaceState.value.capture || captureRaceState.value.capture.model !== 'cap-b') {
  throw new Error('snapshot returned the older capture after workspace lookup: ' + JSON.stringify(captureRaceState.value && captureRaceState.value.capture && captureRaceState.value.capture.model))
}
const captureRaceUnchanged = await call('state', { session: captureRaceSession.id, knownRev: captureRaceState.value.rev })
if (captureRaceUnchanged.value.unchanged !== true) {
  throw new Error('snapshot revision did not match the returned capture revision')
}
console.log('CAPTURE REVISION RACE OK')

// A direct session append observed while pre-step is still awaiting next()
// (for example a compaction checkpoint) must survive staging the decision.
const compactCheckpoint = { id: 'cp-being-observed', role: 'user', source: { kind: 'compact-checkpoint' }, content: [{ type: 'text', text: 'compaction checkpoint text' }] }
await rawWaterfall(assembly, context, async () => assembly)
await pre({ step: 5, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => {
  for (const fn of handlers.get('agent:session/event') || []) {
    fn(session, { type: 'user/message', data: compactCheckpoint })
  }
  return { kind: 'enter', messages: [{ source: { kind: 'runtime-context' }, content: 'cwd C:/tmp' }] }
})
emitStepStart(session)
const compactCapture = await call('state', { session: 'session-test' })
const compactRow = compactCapture.value.capture.messages.find((row) => row.name === 'compact-checkpoint')
if (!compactRow || compactRow.chars !== compactCheckpoint.content[0].text.length || compactRow.suppressible !== true) {
  throw new Error('direct session injection was lost while staging pre-step: ' + JSON.stringify(compactCapture.value.capture.messages))
}
console.log('DIRECT INJECTION DURING PRE-STEP OK')

console.log('PROFILE OK', JSON.stringify({
  sections: out2.sections.map((section) => section.name),
  resolved: state2.value.capture.profileId,
  identityEffective: entry2.value.text,
  identitySource: entry2.value.source.slice(0, 40),
}))

// --- tool restriction reality ---------------------------------------------------
const toolset = {
  id: 'toolset', label: 'Tool set', description: '',
  sections: { mode: 'all', names: [], replace: {} },
  contexts: { mode: 'except', names: ['harness:source'], replace: { 'working-directory:current': 'CUSTOM CWD' } },
  skills: { mode: 'all', names: [], replace: {} },
  tools: { mode: 'except', names: ['run_code', 'pwsh', 'office_convert', 'late_tool'], replace: {} },
  prompt: { prefix: '', suffix: '' },
}
const savedToolset = await call('save-profile', { profile: toolset })
if (!savedToolset.ok) throw new Error('toolset profile save failed')
const pinnedToolset = await call('set-session', { session: 'session-test', profile: 'toolset' })
if (pinnedToolset.value.sessionProfile !== 'toolset') throw new Error('manual pin failed')
// The RPC refreshes the live agent eagerly because tools.resolve() runs before
// agent/pre-step. The restriction must exist before the next step starts.
if (!restrictedTools.includes('pwsh')) throw new Error('set-session did not apply tool restrictions eagerly')
if (!restrictedTools.includes('late_tool')) throw new Error('forward deny for a not-yet-visible tool was dropped')
if (restrictedTools.includes('run_code')) throw new Error('restrict() was asked to deny reserved run_code')
await rawWaterfall(assembly, context, async () => assembly)
await pre({ step: 9, messages: [], modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: [] }))
emitStepStart(session)
if (disposedFibers.length === 0) throw new Error('stale restriction fibers were never disposed')
const shadowSource = shadowedContexts.find((entry) => entry.name === 'harness:source')
if (!shadowSource) throw new Error('missing context shadow for harness:source')
if (shadowSource.text !== '' || shadowSource.required !== false || shadowSource.order !== 30 || shadowSource.interpolate !== false) throw new Error('context shadow mismatch: ' + JSON.stringify(shadowSource))
const shadowCwd = shadowedContexts.find((entry) => entry.name === 'working-directory:current')
if (!shadowCwd) throw new Error('missing context shadow for working-directory:current')
if (shadowCwd.text !== 'CUSTOM CWD' || shadowCwd.order !== 10 || shadowCwd.required !== true) throw new Error('context replace shadow mismatch: ' + JSON.stringify(shadowCwd))
console.log('CONTEXT SHADOW OK', JSON.stringify(shadowedContexts.map((entry) => [entry.name, entry.text, entry.required])))
await waterfall(assembly, context, async () => assembly)
const toolState = await call('state', { session: 'session-test' })
const toolRows = toolState.value.capture.tools
const runCodeRow = toolRows.find((row) => row.name === 'run_code')
const pwshRow = toolRows.find((row) => row.name === 'pwsh')
const officeRow = toolRows.find((row) => row.name === 'office_convert')
if (!runCodeRow || !pwshRow || !officeRow) throw new Error('tool rows missing: ' + JSON.stringify(toolRows.map((row) => row.name)))
const playwrightRow = toolRows.find((row) => row.name === 'mcp__playwright__browser_click')
const codegraphRow = toolRows.find((row) => row.name === 'mcp__codegraph__search')
if (!playwrightRow || !codegraphRow) throw new Error('MCP tool rows missing: ' + JSON.stringify(toolRows.map((row) => row.name)))
if (playwrightRow.group !== 'playwright' || playwrightRow.provider !== 'playwright') throw new Error('playwright MCP row not attributed to its server: ' + JSON.stringify(playwrightRow))
if (codegraphRow.group !== 'codegraph' || codegraphRow.provider !== 'codegraph') throw new Error('codegraph MCP row not attributed to its server: ' + JSON.stringify(codegraphRow))
if (runCodeRow.on !== true) throw new Error('reserved PTC program entry must stay on: ' + JSON.stringify(runCodeRow))
if (pwshRow.on !== false) throw new Error('restricted tool state wrong: ' + JSON.stringify(pwshRow))
if (officeRow.on !== false) throw new Error('global-only tool must not report as on: ' + JSON.stringify(officeRow))
const conditionalRow = toolRows.find((row) => row.name === 'conditional_tool')
if (!conditionalRow || conditionalRow.on !== true || conditionalRow.present !== true) throw new Error('conditional tool state wrong: ' + JSON.stringify(conditionalRow))
console.log('TOOL STATE OK', JSON.stringify(toolRows.map((row) => [row.name, row.on])))
// A tool that appears after the profile was applied is already covered by the
// forward deny and must still be reported as present but blocked.
lateToolVisible = true
await waterfall(assembly, context, async () => assembly)
const lateState = await call('state', { session: 'session-test' })
const lateRow = lateState.value.capture.tools.find((row) => row.name === 'late_tool')
if (!lateRow || lateRow.present !== true || lateRow.blocked !== true || lateRow.on !== false) {
  throw new Error('dynamically added denied tool capture wrong: ' + JSON.stringify(lateRow))
}
lateToolVisible = false
// Restore the capture for the following assertions.
await waterfall(assembly, context, async () => assembly)
const restoredToolState = await call('state', { session: 'session-test' })
if (restoredToolState.value.capture.tools.some((row) => row.name === 'late_tool')) {
  throw new Error('late tool stayed in the capture after it disappeared')
}
console.log('FORWARD TOOL DENY OK')
const toolContexts = toolState.value.capture.contexts
const disabledSourceContext = toolContexts.find((row) => row.name === 'harness:source')
if (!disabledSourceContext || disabledSourceContext.on !== false) throw new Error('disabled context row missing')
const disabledSourceEntry = await call('entry-text', { session: 'session-test', channel: 'contexts', name: 'harness:source' })
if (!disabledSourceEntry.value || disabledSourceEntry.value.source !== 'source') throw new Error('disabled context original lost: ' + JSON.stringify(disabledSourceEntry.value))
const replaceCwdContext = toolContexts.find((row) => row.name === 'working-directory:current')
if (!replaceCwdContext || replaceCwdContext.risk !== true) throw new Error('risk flag missing: ' + JSON.stringify(replaceCwdContext))
const replaceCwdEntry = await call('entry-text', { session: 'session-test', channel: 'contexts', name: 'working-directory:current' })
if (!replaceCwdEntry.value || replaceCwdEntry.value.source !== 'cwd' || replaceCwdEntry.value.text !== 'CUSTOM CWD') throw new Error('replace context source mismatch: ' + JSON.stringify(replaceCwdEntry.value))
console.log('CONTEXT CAPTURE OK', JSON.stringify(toolContexts.map((row) => [row.name, row.on, row.risk === true])))

// --- a normal capture keeps full row text; only over-budget documents are capped ---
const midText = 'M'.repeat(20000)
const midAssembly = Object.assign({}, assembly, {
  sections: assembly.sections.concat([{ name: 'mid:text', text: midText, order: 15000 }]),
})
await waterfall(midAssembly, context, async () => midAssembly)
await call('state', { session: 'session-test' })
const midCatalog = await waitForValue(
  () => { try { return JSON.parse(readFileSync(testHome + '/storages/context-presets/catalog.json', 'utf8')) } catch { return null } },
  (doc) => {
    if (!doc || !doc.sessions) return false
    const sessions = Object.values(doc.sessions).filter((item) => item && item.scope === 'session' && Array.isArray(item.sections)).sort((a, b) => Number(b.at) - Number(a.at))
    const row = sessions[0] && sessions[0].sections.find((entry) => entry.name === 'mid:text')
    return Boolean(row) && row.text.length >= 20000 && sessions[0].truncated !== true
  },
  'full-text capture was not persisted',
)
const midSessions = Object.values(midCatalog.sessions).filter((item) => item && item.scope === 'session' && Array.isArray(item.sections)).sort((a, b) => Number(b.at) - Number(a.at))
const midCapture = midSessions[0]
if (!midCapture) throw new Error('mid capture missing')
const midRow = midCapture.sections.find((row) => row.name === 'mid:text')
if (!midRow || midRow.text.length < 20000) throw new Error('normal capture was truncated: ' + (midRow ? midRow.text.length : 'missing'))
if (midCapture.truncated === true) throw new Error('normal capture marked truncated')
console.log('FULL TEXT OK', JSON.stringify({ text: midRow.text.length, truncated: midCapture.truncated === true }))

// --- the persisted catalog keeps full captures without trimming ----------------
const bigText = '预设'.repeat(95000)
const hugeAssembly = Object.assign({}, assembly, {
  sections: assembly.sections.concat([1, 2, 3, 4, 5].map((index) => ({ name: 'huge:' + index, text: bigText + index, order: 20000 + index }))),
})
await waterfall(hugeAssembly, context, async () => hugeAssembly)
await call('state', { session: 'session-test' })
const rawCatalog = await waitForValue(
  () => { try { return readFileSync(testHome + '/storages/context-presets/catalog.json', 'utf8') } catch { return '' } },
  (text) => {
    if (!text) return false
    if (!text.startsWith('{\n  "version": 1,\n') || !text.endsWith('\n')) return false
    try {
      const document = JSON.parse(text)
      if (document.truncated === true) return false
      const sessions = Object.values(document.sessions || {}).filter((item) => item && item.scope === 'session' && Array.isArray(item.sections))
        .sort((a, b) => Number(b.at) - Number(a.at))
      const top = sessions[0]
      return Boolean(top) && top.sections.length >= 6 && top.sections.some((row) => typeof row.name === 'string' && row.name.startsWith('huge:') && row.text.length >= bigText.length)
    } catch (error) {
      return false
    }
  },
  'full catalog was not persisted',
)
const rawCatalogBytes = Buffer.byteLength(rawCatalog, 'utf8')
if ((statSync(testHome + '/storages/context-presets/catalog.json').mode & 0o777) !== 0o600) throw new Error('catalog.json permissions are not 0600')
if (!rawCatalog.startsWith('{\n  "version": 1,\n') || !rawCatalog.endsWith('\n')) throw new Error('catalog.json is not pretty-printed with a trailing newline')
const parsedCatalog = JSON.parse(rawCatalog)
if (parsedCatalog.version !== 1 || !parsedCatalog.sessions) throw new Error('catalog shape: ' + parsedCatalog.version)
const persistedList = Object.values(parsedCatalog.sessions).filter((item) => item && item.scope === 'session' && Array.isArray(item.sections)).sort((a, b) => Number(b.at) - Number(a.at))
if (persistedList.length === 0) throw new Error('catalog has no session capture')
const persisted = persistedList[0]
if (parsedCatalog.truncated === true) throw new Error('catalog marked truncated unexpectedly')
if (persisted.sections.length < 6) throw new Error('catalog lost rows: ' + persisted.sections.length)
if (!persisted.sections.some((row) => typeof row.name === 'string' && row.name.startsWith('huge:') && row.text.length >= bigText.length)) throw new Error('catalog truncated huge rows')
console.log('CATALOG OK', JSON.stringify({ bytes: rawCatalogBytes, chars: rawCatalog.length, sessions: persistedList.length, sections: persisted.sections.length, truncated: parsedCatalog.truncated }))

// --- a context-only edit rebuilds the shadow on an explicit re-pin ---------------
const contextOnly = {
  id: 'ctx-only', label: 'Context only', description: '',
  sections: { mode: 'all', names: [], replace: {} },
  contexts: { mode: 'except', names: ['harness:source'], replace: {} },
  skills: { mode: 'all', names: [], replace: {} },
  tools: { mode: 'all', names: [], replace: {} },
  prompt: { prefix: '', suffix: '' },
}
// The RPC now refreshes live agents eagerly (tools resolve before pre-step), so
// the shadow is registered by set-session itself rather than by the next pre-step.
const shadowsBefore = shadowedContexts.length
await call('save-profile', { profile: contextOnly })
await call('set-session', { session: 'session-test', profile: 'ctx-only' })
const registered = shadowedContexts.slice(shadowsBefore)
if (!registered.some((entry) => entry.name === 'harness:source' && entry.text === '')) throw new Error('context-only profile did not register its shadow')
await rawWaterfall(assembly, context, async () => assembly)
await pre({ step: 10, messages: [], modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: [] }))
emitStepStart(session)
if (shadowedContexts.length !== shadowsBefore + 1) throw new Error('context shadow re-registered on the next pre-step')
const disposalsAfterFirst = disposedFibers.length
// Same tools/skills, contexts back to "all": the old shadow must be disposed and no
// new one registered, even though the tool/skill signature did not change.
contextOnly.contexts = { mode: 'all', names: [], replace: {} }
await call('save-profile', { profile: contextOnly })
await call('set-session', { session: 'session-test', profile: 'ctx-only' })
await rawWaterfall(assembly, context, async () => assembly)
await pre({ step: 11, messages: [], modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: [] }))
emitStepStart(session)
if (shadowedContexts.length !== shadowsBefore + 1) throw new Error('context shadow re-registered for contexts=all: ' + (shadowedContexts.length - shadowsBefore))
if (!disposedFibers.slice(disposalsAfterFirst).includes('systemPrompt')) throw new Error('context-only re-pin left the stale shadow in place')
console.log('CONTEXT SHADOW REFRESH OK')

// --- persona prefix/suffix follow section order and resolve known variables ------
const personaProfile = {
  id: 'persona-order', label: 'Persona order', description: '',
  sections: { mode: 'except', names: ['deployment:persona-prefix'], replace: {} },
  contexts: { mode: 'all', names: [], replace: {} },
  skills: { mode: 'all', names: [], replace: {} },
  tools: { mode: 'all', names: [], replace: {} },
  prompt: { prefix: 'P {{model}} {{unknown}}', suffix: 'S' },
}
await call('save-profile', { profile: personaProfile })
await call('set-session', { session: 'session-test', profile: 'persona-order' })
const personaAssembly = {
  sections: [
    { name: 'harness:identity', text: 'identity', order: -1000 },
    { name: 'deployment:persona-prefix', text: 'host {{model}}', order: 0 },
    { name: 'app:web-surface', text: 'web', order: 10100 },
    { name: 'late:section', text: 'late', order: 15000 },
  ],
  contexts: [],
  variables: { model: 'deepseek-flash' },
}
const personaOut = await waterfall(personaAssembly, context, async () => personaAssembly)
const personaNames = personaOut.sections.map((section) => section.name)
const expectedOrder = ['harness:identity', 'deployment:persona-prefix', 'app:web-surface', 'deployment:persona-suffix', 'late:section']
if (JSON.stringify(personaNames) !== JSON.stringify(expectedOrder)) throw new Error('persona sections out of order: ' + JSON.stringify(personaNames))
const prefixRow = personaOut.sections.find((section) => section.name === 'deployment:persona-prefix')
if (prefixRow.text !== 'P deepseek-flash {{unknown}}') throw new Error('persona prefix interpolation: ' + prefixRow.text)
if (prefixRow.interpolate !== false) throw new Error('persona prefix must not re-interpolate')
console.log('PERSONA ORDER OK', JSON.stringify(personaNames))

// --- rewritten sections/contexts keep unknown variables literal ----------------
const rewriteProfile = {
  id: 'rewrite-safe', label: 'Rewrite safe', description: '',
  sections: { mode: 'all', names: [], replace: { 'harness:identity': 'Print {{missing}} and {{model}}' } },
  contexts: { mode: 'all', names: [], replace: { 'harness:source': 'Ctx {{missing}} {{model}}' } },
  skills: { mode: 'all', names: [], replace: {} },
  tools: { mode: 'all', names: [], replace: {} },
  messages: { mode: 'all', names: [], replace: {} },
  prompt: { prefix: 'Pre {{missing}} {{model}}', suffix: 'Suf {{missing}}' },
}
if (!(await call('save-profile', { profile: rewriteProfile })).ok) throw new Error('rewrite profile save failed')
if (!(await call('set-session', { session: 'session-test', profile: 'rewrite-safe' })).ok) throw new Error('rewrite profile pin failed')
const rewriteOut = await waterfall(assembly, context, async () => assembly)
const rewriteIdentity = rewriteOut.sections.find((section) => section.name === 'harness:identity')
if (!rewriteIdentity || rewriteIdentity.text !== 'Print {{missing}} and deepseek-flash' || rewriteIdentity.interpolate !== false) {
  throw new Error('section rewrite did not protect unknown variables: ' + JSON.stringify(rewriteIdentity))
}
const rewriteContext = rewriteOut.contexts.find((contextRow) => contextRow.name === 'harness:source')
if (!rewriteContext || rewriteContext.text !== 'Ctx {{missing}} deepseek-flash' || rewriteContext.interpolate !== false) {
  throw new Error('context rewrite did not protect unknown variables: ' + JSON.stringify(rewriteContext))
}
const rewritePrefix = rewriteOut.sections.find((section) => section.name === 'deployment:persona-prefix')
if (!rewritePrefix || rewritePrefix.text !== 'Pre {{missing}} deepseek-flash' || rewritePrefix.interpolate !== false) {
  throw new Error('persona prefix interpolation wrong: ' + JSON.stringify(rewritePrefix))
}
const rewriteSuffix = rewriteOut.sections.find((section) => section.name === 'deployment:persona-suffix')
if (!rewriteSuffix || rewriteSuffix.text !== 'Suf {{missing}}' || rewriteSuffix.interpolate !== false) {
  throw new Error('persona suffix interpolation wrong: ' + JSON.stringify(rewriteSuffix))
}
const rewriteEntry = await call('entry-text', { session: 'session-test', channel: 'sections', name: 'harness:identity' })
if (!rewriteEntry.value || rewriteEntry.value.text !== 'Print {{missing}} and deepseek-flash' || !rewriteEntry.value.source.includes('DeepSeek')) {
  throw new Error('rewrite capture text wrong: ' + JSON.stringify(rewriteEntry))
}
const rewriteContextEntry = await call('entry-text', { session: 'session-test', channel: 'contexts', name: 'harness:source' })
if (!rewriteContextEntry.value || rewriteContextEntry.value.text !== 'Ctx {{missing}} deepseek-flash') {
  throw new Error('rewrite context capture wrong: ' + JSON.stringify(rewriteContextEntry))
}
console.log('REWRITE INTERPOLATION OK')

// --- a rejected step must not replace the last admitted capture ----------------
const beforeReject = (await call('state', { session: 'session-test' })).value.capture
if (!beforeReject) throw new Error('capture missing before reject test')
const rejectAssembly = {
  ...assembly,
  sections: assembly.sections.map((section) => (section.name === 'harness:identity' ? { ...section, text: 'REJECTED STEP' } : section)),
}
await rawWaterfall(rejectAssembly, { ...context, modelSelection: { provider: 'cpa', model: 'rejected-model' } }, async () => rejectAssembly)
const rejectedDecision = await pre({ step: 41, messages: [], modelSelection: { provider: 'cpa', model: 'rejected-model' } }, async () => ({
  kind: 'reject',
  messages: [{ source: { kind: 'user' }, content: [{ type: 'text', text: 'rejected' }] }],
}))
if (!rejectedDecision || rejectedDecision.kind !== 'reject') throw new Error('reject fixture did not return reject')
const afterReject = (await call('state', { session: 'session-test' })).value.capture
if (!afterReject || afterReject.id !== beforeReject.id || afterReject.model !== beforeReject.model || afterReject.profileId !== beforeReject.profileId) {
  throw new Error('rejected step replaced the admitted capture: ' + JSON.stringify({ before: beforeReject && { id: beforeReject.id, model: beforeReject.model, profile: beforeReject.profileId }, after: afterReject && { id: afterReject.id, model: afterReject.model, profile: afterReject.profileId } }))
}
if (afterReject.sections.find((row) => row.name === 'harness:identity').text === 'REJECTED STEP') {
  throw new Error('rejected assembly leaked into the admitted capture')
}
console.log('REJECTED STEP CAPTURE OK')

// --- an aborted turn after assembly drops its candidate ------------------------
const beforeTurnEnd = (await call('state', { session: 'session-test' })).value.capture
const abortAssembly = {
  ...assembly,
  sections: assembly.sections.map((section) => (section.name === 'harness:identity' ? { ...section, text: 'ABORTED TURN' } : section)),
}
await rawWaterfall(abortAssembly, { ...context, modelSelection: { provider: 'cpa', model: 'aborted-model' } }, async () => abortAssembly)
for (const fn of handlers.get('agent:session/event') || []) fn(session, { type: 'turn/end', data: {} })
const afterTurnEnd = (await call('state', { session: 'session-test' })).value.capture
if (!afterTurnEnd || afterTurnEnd.id !== beforeTurnEnd.id || afterTurnEnd.model !== beforeTurnEnd.model) {
  throw new Error('aborted turn replaced the admitted capture: ' + JSON.stringify({ before: beforeTurnEnd.id, after: afterTurnEnd && afterTurnEnd.id }))
}
// A pre-step without any assembled candidate must not mix messages into the
// previous admitted capture.
await pre({ step: 43, messages: [], modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({
  kind: 'enter',
  messages: [{ source: { kind: 'runtime-context' }, content: 'stale candidate message' }],
}))
emitStepStart(session)
// The host appends the admitted decision messages after step/start; for a
// step with no candidate those direct session events must also be ignored.
for (const fn of handlers.get('agent:session/event') || []) {
  fn(session, { type: 'user/message', data: { source: { kind: 'compact-checkpoint' }, content: 'orphan step append' } })
}
const afterMissingCandidate = (await call('state', { session: 'session-test' })).value.capture
if (!afterMissingCandidate || afterMissingCandidate.id !== beforeTurnEnd.id
  || JSON.stringify(afterMissingCandidate.messages) !== JSON.stringify(beforeTurnEnd.messages)) {
  throw new Error('missing candidate mixed messages into the admitted capture: ' + JSON.stringify(afterMissingCandidate && afterMissingCandidate.messages))
}
for (const fn of handlers.get('agent:session/event') || []) fn(session, { type: 'step/end', data: {} })
for (const fn of handlers.get('agent:session/event') || []) {
  fn(session, { type: 'developer/message', data: { message: { source: { kind: 'tool-registry' }, content: 'next step note' } } })
}
const afterStepEnd = (await call('state', { session: 'session-test' })).value.capture
if (!afterStepEnd || !afterStepEnd.messages.some((row) => row.name === 'tool-registry')) {
  throw new Error('step/end did not resume observation: ' + JSON.stringify(afterStepEnd && afterStepEnd.messages))
}
console.log('ABORTED STEP CAPTURE OK')

// --- disabling tools:sdk must not reclassify a PTC session as native -------------
const noSdk = {
  id: 'no-sdk', label: 'No SDK', description: '',
  sections: { mode: 'except', names: ['tools:sdk'], replace: {} },
  contexts: { mode: 'all', names: [], replace: {} },
  skills: { mode: 'all', names: [], replace: {} },
  tools: { mode: 'all', names: [], replace: {} },
  prompt: { prefix: '', suffix: '' },
}
await call('save-profile', { profile: noSdk })
await call('set-session', { session: 'session-test', profile: 'no-sdk' })
const noSdkOut = await waterfall(assembly, context, async () => assembly)
const noSdkSection = noSdkOut.sections.find((section) => section.name === 'tools:sdk')
if (!noSdkSection || noSdkSection.text !== '') throw new Error('tools:sdk was not withdrawn with empty text: ' + JSON.stringify(noSdkSection))
const noSdkState = await call('state', { session: 'session-test' })
const noSdkCapture = noSdkState.value.capture
if (noSdkCapture.ptc !== true) throw new Error('PTC was lost when the preset disabled tools:sdk')
if (noSdkCapture.totals.tools !== 0) throw new Error('PTC tool tokens were counted: ' + noSdkCapture.totals.tools)
const noSdkRunCode = noSdkCapture.tools.find((row) => row.name === 'run_code')
if (!noSdkRunCode || noSdkRunCode.sent !== true || noSdkRunCode.sdk !== false) {
  throw new Error('PTC program entry was not marked as directly sent: ' + JSON.stringify(noSdkRunCode))
}
const noSdkBindings = noSdkCapture.tools.filter((row) => row.name !== 'run_code' && row.present === true)
if (noSdkBindings.length === 0 || !noSdkBindings.every((row) => row.sent === false && row.sdk === true)) {
  throw new Error('PTC SDK bindings were marked as directly sent: ' + JSON.stringify(noSdkCapture.tools))
}
console.log('PTC DETECTION OK', JSON.stringify({ ptc: noSdkCapture.ptc, tools: noSdkCapture.totals.tools }))

// --- chip view stays cheap and never materializes a capture ----------------------
const chipView = await call('state', { session: 'session-test', view: 'chip' })
if (chipView.value.capture !== null) throw new Error('chip view materialized a capture')
if (chipView.value.profiles.some((profile) => profile.sections !== undefined)) throw new Error('chip view shipped full profiles')
if (!chipView.value.profiles.every((profile) => typeof profile.id === 'string' && typeof profile.label === 'string')) throw new Error('chip profiles malformed')
console.log('CHIP VIEW OK', JSON.stringify({ profiles: chipView.value.profiles.length, resolved: chipView.value.resolved }))

// --- an unchanged revision is answered without a snapshot ------------------------
const revisioned = await call('state', { session: 'session-test' })
const unchanged = await call('state', { session: 'session-test', knownRev: revisioned.value.rev })
if (unchanged.value.unchanged !== true) throw new Error('unchanged revision was re-sent')
if (unchanged.value.profiles !== undefined || unchanged.value.capture !== undefined) throw new Error('unchanged envelope carries a snapshot')
console.log('REVISION OK', revisioned.value.rev)

// --- one apply writes every profile in a single mutation -------------------------
const batched = await call('apply', {
  profiles: [
    { ...profile, id: 'batched-a', label: 'Batched A' },
    { ...profile, id: 'batched-b', label: 'Batched B' },
  ],
})
if (!batched.ok) throw new Error('apply failed: ' + JSON.stringify(batched.error))
const batchedIds = batched.value.profiles.map((entry) => entry.id)
if (batchedIds.indexOf('batched-a') < 0 || batchedIds.indexOf('batched-b') < 0) throw new Error('apply did not save every profile: ' + batchedIds.join(','))
const batchedFile = JSON.parse(readFileSync(testHome + '/storages/context-presets/state.json', 'utf8'))
if (!batchedFile.profiles['batched-a'] || !batchedFile.profiles['batched-b']) throw new Error('apply did not persist')
const badApply = await call('apply', { profiles: [{ id: 'bad id', label: 'x' }] })
if (!badApply.ok) throw new Error('apply rejected a valid free-form profile id: ' + JSON.stringify(badApply.error))
// A rejected batch must not leak its already-validated entries into memory.
const atomicApply = await call('apply', { profiles: [{ ...profile, id: 'atomic-ok', label: 'Atomic' }, { label: 'x' }] })
if (atomicApply.ok !== false) throw new Error('partial apply was accepted')
const afterAtomic = await call('state', {})
if (afterAtomic.value.profiles.some((entry) => entry.id === 'atomic-ok')) throw new Error('partial apply leaked into memory')
if (JSON.parse(readFileSync(testHome + '/storages/context-presets/state.json', 'utf8')).profiles['atomic-ok']) throw new Error('partial apply leaked to disk')
console.log('APPLY BATCH OK')

// --- 0.1-only channel modes and wildcards degrade safely ------------------------
const legacy = await call('save-profile', {
  profile: {
    id: 'legacy-only', label: 'Legacy only',
    sections: { mode: 'only', names: ['harness:identity'] },
    contexts: { mode: 'except', names: ['mcp__*'] },
    skills: { mode: 'except', names: ['office'] },
    tools: { mode: 'all', names: [] },
  },
})
const legacyProfile = legacy.value.profiles.find((entry) => entry.id === 'legacy-only')
if (legacyProfile.sections.mode !== 'all' || legacyProfile.sections.names.length !== 0) throw new Error('only mode did not degrade to all')
if (legacyProfile.contexts.names.length !== 1) throw new Error('exact channel exclusion lost')
const cappedNames = await call('save-profile', { profile: { id: 'capped', sections: { mode: 'except', names: Array.from({ length: 300 }, (_, index) => 'n' + index) } } })
if (!cappedNames.ok) throw new Error('over-cap exclusion list was rejected: ' + JSON.stringify(cappedNames))
const cappedState = await call('state', {})
const cappedProfile = cappedState.value.profiles.find((entry) => entry.id === 'capped')
if (!cappedProfile || cappedProfile.sections.names.length !== 300) throw new Error('over-cap exclusion list was truncated')
const overTools = await call('save-profile', { profile: { id: 'over-tools', tools: { mode: 'except', names: Array.from({ length: 201 }, (_, index) => 'tool-' + index) } } })
if (!overTools.ok) throw new Error('201 disabled tools were rejected: ' + JSON.stringify(overTools))
const overSuffix = await call('save-profile', { profile: { id: 'over-suffix', prompt: { prefix: '', suffix: 's'.repeat(200001) } } })
if (!overSuffix.ok) throw new Error('over-long persona suffix was rejected: ' + JSON.stringify(overSuffix))
const overDescription = await call('save-profile', { profile: { id: 'over-desc', description: 'd'.repeat(4001) } })
if (!overDescription.ok) throw new Error('over-long description was rejected: ' + JSON.stringify(overDescription))
const overReplace = await call('save-profile', { profile: { id: 'over-replace', sections: { mode: 'all', names: [], replace: Object.fromEntries(Array.from({ length: 201 }, (_, index) => ['k' + index, 'v'])) } } })
if (!overReplace.ok) throw new Error('too many replacements were rejected: ' + JSON.stringify(overReplace))
const longReplace = await call('save-profile', { profile: { id: 'long-replace', contexts: { mode: 'all', names: [], replace: { 'app:web-surface': 'x'.repeat(200001) } } } })
if (!longReplace.ok) throw new Error('over-long rewritten context was rejected: ' + JSON.stringify(longReplace))
const exactCap = await call('save-profile', { profile: { id: 'capped', tools: { mode: 'except', names: Array.from({ length: 200 }, (_, index) => 'tool-' + index) } } })
if (!exactCap.ok) throw new Error('300 + 200 disabled tools were rejected: ' + JSON.stringify(exactCap.error))
console.log('LEGACY CHANNELS OK')

// --- parent merge that overflows a descendant replacement map is rejected -------
const overflowReplacements = (count) => Object.fromEntries(Array.from({ length: count }, (_, index) => ['k' + index, 'v' + index]))
const overflowParent = {
  id: 'overflow-parent', label: 'Overflow parent', description: '',
  sections: { mode: 'except', names: ['X'], replace: overflowReplacements(199) },
  contexts: { mode: 'all', names: [], replace: {} },
  skills: { mode: 'all', names: [], replace: {} },
  tools: { mode: 'all', names: [], replace: {} },
  messages: { mode: 'all', names: [], replace: {} },
  prompt: { prefix: '', suffix: '' },
}
if (!(await call('save-profile', { profile: overflowParent })).ok) throw new Error('overflow parent fixture failed')
const overflowBranch = {
  ...overflowParent,
  id: 'overflow-parent-1',
  label: 'Overflow branch',
  sections: { mode: 'all', names: [], replace: { X: 'branch' } },
  own: { sections: ['X'], contexts: [], skills: [], tools: [], messages: [] },
}
const overflowBranchSaved = await call('save-profile', { profile: overflowBranch })
if (!overflowBranchSaved.ok) throw new Error('overflow branch fixture failed: ' + JSON.stringify(overflowBranchSaved.error))
const overflowParentEdit = await call('save-profile', { profile: { ...overflowParent, sections: { mode: 'except', names: ['X'], replace: overflowReplacements(200) } } })
if (!overflowParentEdit.ok) throw new Error('parent edit was rejected: ' + JSON.stringify(overflowParentEdit))
const overflowState = await call('state', {})
const overflowParentAfter = overflowState.value.profiles.find((entry) => entry.id === 'overflow-parent')
const overflowBranchAfter = overflowState.value.profiles.find((entry) => entry.id === 'overflow-parent-1')
if (Object.keys(overflowParentAfter.sections.replace).length !== 200) throw new Error('parent edit did not persist')
if (!overflowBranchAfter || overflowBranchAfter.sections.mode !== 'all' || overflowBranchAfter.sections.replace.X !== 'branch') {
  throw new Error('branch was not independent of parent edit: ' + JSON.stringify(overflowBranchAfter && overflowBranchAfter.sections))
}
const overflowBatchParent = {
  ...overflowParent,
  id: 'overflow-batch',
  label: 'Overflow batch parent',
  sections: { mode: 'except', names: ['X'], replace: Object.fromEntries(Array.from({ length: 200 }, (_, index) => ['b' + index, 'v' + index])) },
}
const overflowBatchBranch = {
  ...overflowParent,
  id: 'overflow-batch-1',
  label: 'Overflow batch branch',
  sections: { mode: 'all', names: [], replace: { X: 'branch' } },
  own: { sections: ['X'], contexts: [], skills: [], tools: [], messages: [] },
}
const overflowBatch = await call('apply', { profiles: [overflowBatchParent, overflowBatchBranch] })
if (!overflowBatch.ok) throw new Error('batch profiles were rejected: ' + JSON.stringify(overflowBatch.error))
const overflowBatchState = await call('state', {})
if (!overflowBatchState.value.profiles.some((entry) => entry.id === 'overflow-batch' || entry.id === 'overflow-batch-1')) {
  throw new Error('batch profiles were not saved')
}
console.log('BRANCH INDEPENDENCE OK')

// --- client render + interaction smoke ------------------------------------------
// The client is mounted against the real RPC handler, so its effects and state
// updates run: loading, channel filtering, drafting a toggle and the chip menu
// are exercised rather than injected positionally.
rpcHandler = (channel, endpoint, payload) => call(endpoint, payload || {})
const pageComponent = registrations.find((entry) => entry.name === 'main').component
const panelComponent = registrations.find((entry) => entry.name === 'sidebar.panellist').component
const chipComponent = registrations.find((entry) => entry.name === 'conversation.input.right').component
const sessionViewComponent = registrations.find((entry) => entry.name === 'conversation.view').component
if (typeof pageComponent !== 'function' || typeof panelComponent !== 'function' || typeof chipComponent !== 'function' || typeof sessionViewComponent !== 'function') throw new Error('slot components not captured')
const panelLabel = registrations.find((entry) => entry.name === 'sidebar.panellist').label()
if (typeof panelLabel !== 'string' || panelLabel.length === 0) throw new Error('panel label thunk failed')
mount(panelComponent, { size: 16 }).unmount()

// A numeric root for the profile-tree test: branches and siblings derive their
// ids from this node.
await call('save-profile', { profile: { ...profile, id: 'profile-1', label: 'clean', description: 'tree source' } })
const previousDefault = (await call('state', {})).value.defaultProfile
const pageDefault = await call('set-default', { id: 'toolset' })
if (!pageDefault.ok) throw new Error('page default setup failed')
const waitForTree = async (getTree, predicate, message, timeout = 5000) => {
  const deadline = Date.now() + timeout
  for (;;) {
    if (predicate(getTree())) return
    if (Date.now() >= deadline) throw new Error(message)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
const waitForUi = (predicate, message, timeout) => waitForTree(() => page.tree(), predicate, message, timeout)
let page = mount(pageComponent, {})
await settle()
await waitForUi((currentTree) => textOf(currentTree).includes('page.tab.entries'), 'main page did not load')
let tree = page.tree()
if (!textOf(tree).includes('harness:identity')) throw new Error('page did not render capture rows')
if (!textOf(tree).includes('entries.visibleChars')) throw new Error('page did not show the visible character total')
if (!textOf(tree).includes('page.tab.entries') || !textOf(tree).includes('page.tab.overview')) throw new Error('page tabs missing')
// The main page is the global catalog, not a session view.
if (textOf(tree).includes('page.subtitle.session') || textOf(tree).includes('page.subtitle.host')) throw new Error('main page leaked session info')
if (!textOf(tree).includes('page.subtitle.detail')) throw new Error('main page lost its global subtitle')
if (!textOf(tree).includes('channel.messages')) throw new Error('main page lost the session-injection channel')
if (!textOf(tree).includes('origin.message')) throw new Error('main page lost the session-injection origin filter')
if (!textOf(tree).includes('origin.preset')) throw new Error('main page lost the agent-preset origin filter')
if (!textOf(tree).includes('time-context')) throw new Error('main page lost the time-context injection row')
if (!textOf(tree).includes('origin.presetText')) throw new Error('main page did not render the agent-preset badge')
const timeContextRow = findAll(tree, (node) => node.props && node.props.className === 'cp-row' && textOf(node).includes('time-context'))[0]
if (!timeContextRow || findAll(timeContextRow, (node) => node.type === 'button' && node.props.role === 'switch').length !== 1) {
  throw new Error('main page did not offer a toggle for time-context')
}
const hostMessageRow = findAll(tree, (node) => node.props && node.props.className === 'cp-row' && textOf(node).includes('model-selection'))[0]
if (!hostMessageRow || findAll(hostMessageRow, (node) => node.type === 'button' && node.props.role === 'switch').length !== 1) {
  throw new Error('main page did not offer a toggle for a host session injection')
}
// A global catalog knows which tools are registered, not which ones a session
// actually receives: a profile toggle must not be called ineffective there.
if (textOf(tree).includes('entries.badge.ineffective')) throw new Error('global capture claimed an ineffective toggle')

// --- the target selector is a profile tree with sibling/branch creation -------
const treeTrigger = findAll(tree, (node) => node.type === 'button' && node.props && node.props.className === 'cp-btn cp-profile-trigger')[0]
if (!treeTrigger) throw new Error('profile tree trigger missing')
const openProfileTree = async () => {
  const trigger = findAll(page.tree(), (node) => node.type === 'button' && node.props && node.props.className === 'cp-btn cp-profile-trigger')[0]
  trigger.props.onClick()
  await settle()
}
const profileRow = (id) => findAll(page.tree(), (node) => node.props && node.props.className === 'cp-profile-row')
  .find((row) => findAll(row, (node) => node.props && node.props.className === 'cp-profile-id' && textOf(node) === id).length > 0)
const clickProfileAction = async (id, glyph) => {
  const before = (await call('state', {})).value.profiles.length
  await openProfileTree()
  const row = profileRow(id)
  if (!row) throw new Error('profile tree row missing: ' + id)
  const button = findAll(row, (node) => node.type === 'button' && textOf(node) === glyph)[0]
  if (!button) throw new Error('profile tree action missing: ' + id + ' ' + glyph)
  button.props.onClick()
  await waitForValue(
    async () => (await call('state', {})).value,
    (value) => value.profiles.length > before,
    'profile tree action did not create a profile: ' + id + ' ' + glyph,
  )
  await settle()
}
await clickProfileAction('profile-1', '↳')
const afterBranch = await call('state', {})
const branchProfile = afterBranch.value.profiles.find((entry) => entry.id === 'profile-1-1')
if (!branchProfile) throw new Error('branch profile-1-1 was not created: ' + afterBranch.value.profiles.map((entry) => entry.id).join(','))
if (branchProfile.label !== 'entries.untitled') throw new Error('branch profile was not unnamed: ' + branchProfile.label)
if (JSON.stringify(branchProfile.sections) !== JSON.stringify(profile.sections)) throw new Error('branch profile did not clone its source config')
await clickProfileAction('profile-1', '+')
const afterSibling = await call('state', {})
if (!afterSibling.value.profiles.some((entry) => entry.id === 'profile-2')) throw new Error('root sibling profile-2 was not created')
await clickProfileAction('profile-1-1', '+')
const afterBranchSibling = await call('state', {})
if (!afterBranchSibling.value.profiles.some((entry) => entry.id === 'profile-1-2')) throw new Error('branch sibling profile-1-2 was not created')
await clickProfileAction('profile-1-1', '↳')
const afterNestedBranch = await call('state', {})
if (!afterNestedBranch.value.profiles.some((entry) => entry.id === 'profile-1-1-1')) throw new Error('nested branch profile-1-1-1 was not created')
await clickProfileAction('profile-1-1', '⧉')
const afterSubtreeClone = await call('state', {})
if (!afterSubtreeClone.value.profiles.some((entry) => entry.id === 'profile-1-3')) throw new Error('subtree sibling profile-1-3 was not created')
if (!afterSubtreeClone.value.profiles.some((entry) => entry.id === 'profile-1-3-1')) throw new Error('subtree sibling did not clone profile-1-1-1')
await openProfileTree()
const finalTree = findAll(page.tree(), (node) => node.props && node.props.className === 'cp-profile-row').map((row) => textOf(row))
if (!finalTree.some((label) => label.includes('profile-1-1-1'))) throw new Error('nested branch missing from the tree: ' + JSON.stringify(finalTree))
const rootRow = profileRow('profile-1')
const rootPick = findAll(rootRow, (node) => node.type === 'button' && node.props.role === 'treeitem')[0]
if (!rootPick) throw new Error('profile-1 tree item missing')
rootPick.props.onClick()
await settle()
console.log('PROFILE TREE OK', JSON.stringify(afterSubtreeClone.value.profiles.map((entry) => entry.id).filter((id) => id.startsWith('profile-1') || id === 'profile-2')))
tree = page.tree()

// Branches are independent copies: a parent draft change does not lock or
// rewrite the branch editor.
const entryRow = (name) => findAll(page.tree(), (node) => node.props && node.props.className === 'cp-row')
  .find((row) => findAll(row, (node) => node.props && node.props.className === 'cp-name' && textOf(node) === name).length > 0)
const entrySwitch = (row) => findAll(row, (node) => node.type === 'button' && node.props.role === 'switch')[0]
const selectProfile = async (id) => {
  await openProfileTree()
  const row = profileRow(id)
  if (!row) throw new Error('profile tree row missing: ' + id)
  const pick = findAll(row, (node) => node.type === 'button' && node.props.role === 'treeitem')[0]
  if (!pick) throw new Error('profile tree item missing: ' + id)
  pick.props.onClick()
  await settle()
}
const parentToolRead = entryRow('tool:read')
if (!parentToolRead) throw new Error('tool:read row missing on the parent')
const parentToolSwitch = entrySwitch(parentToolRead)
if (!parentToolSwitch || parentToolSwitch.props['aria-checked'] !== false) throw new Error('parent fixture did not start with tool:read disabled')
parentToolSwitch.props.onClick()
await settle()
await selectProfile('profile-1-1')
const branchToolRead = entryRow('tool:read')
if (!branchToolRead) throw new Error('tool:read row missing on the branch')
const branchToolSwitch = entrySwitch(branchToolRead)
if (!branchToolSwitch || branchToolSwitch.props.disabled === true) throw new Error('branch entry was locked')
if (textOf(branchToolRead).includes('entries.badge.inherited')) throw new Error('branch still showed an inherited badge')
branchToolSwitch.props.onClick()
await settle()
const branchToggled = entrySwitch(entryRow('tool:read'))
if (!branchToggled || branchToggled.props['aria-checked'] !== true) throw new Error('branch could not toggle independently')
await selectProfile('profile-1')
const reverted = entrySwitch(entryRow('tool:read'))
if (!reverted) throw new Error('tool:read switch missing after returning to the parent')
if (reverted.props['aria-checked'] !== true) throw new Error('parent draft lost its toggle')
reverted.props.onClick()
await settle()
console.log('CLIENT DRAFT INDEPENDENCE OK')

const bindingsTab = findAll(tree, (node) => node.type === 'button' && textOf(node) === 'page.tab.bindings')[0]
if (!bindingsTab) throw new Error('bindings tab missing')
bindingsTab.props.onClick()
await settle()
tree = page.tree()
if (!textOf(tree).includes('bindings.heading')) throw new Error('bindings panel did not render')
if (!textOf(tree).includes('bindings.hint')) throw new Error('bindings hint missing')
const bindingTable = findAll(tree, (node) => node.props && node.props.className === 'cp-table')[0]
if (!bindingTable) throw new Error('binding table missing')
if (!textOf(tree).includes('Alpha') || !textOf(tree).includes('Beta')) throw new Error('known workspaces missing from the picker')
const workspaceInputs = findAll(tree, (node) => node.type === 'input' && node.props.value === 'C:/workspace-beta')
if (workspaceInputs.length === 0) throw new Error('workspace binding row missing')
const modelInputs = findAll(tree, (node) => node.type === 'input' && node.props.value === 'deepseek-flash')
if (modelInputs.length === 0) throw new Error('model binding row missing')
// Rows reorder by dragging the handle; the old up/down arrow buttons are gone.
const bindingRowNodes = (value) => findAll(value, (node) => node.type === 'tr' && node.props && String(node.props.className || '').includes('cp-binding-row'))
const bindingRowValues = (value) => bindingRowNodes(value).map((row) => findAll(row, (node) => node.type === 'input').map((input) => input.props.value))
const bindingRowsBefore = bindingRowValues(bindingTable)
const dragHandles = findAll(bindingTable, (node) => node.props && node.props.className === 'cp-drag')
if (dragHandles.length !== bindingRowsBefore.length) throw new Error('drag handle missing from a binding row: ' + dragHandles.length + '/' + bindingRowsBefore.length)
if (findAll(bindingTable, (node) => node.type === 'button' && (textOf(node) === '↑' || textOf(node) === '↓')).length > 0) {
  throw new Error('binding up/down arrows were not removed')
}
if (bindingRowsBefore.length < 3) throw new Error('binding drag fixture too small: ' + JSON.stringify(bindingRowsBefore))
dragHandles[0].props.onDragStart({ dataTransfer: { effectAllowed: '', setData() {}, setDragImage() {} }, currentTarget: null })
await settle()
tree = page.tree()
const dragRows = bindingRowNodes(tree)
dragRows[2].props.onDragOver({ preventDefault() {}, dataTransfer: {}, currentTarget: null })
dragRows[2].props.onDrop({ preventDefault() {}, dataTransfer: {}, currentTarget: null })
await settle()
tree = page.tree()
const bindingRowsAfter = bindingRowValues(tree)
if (bindingRowsAfter[0][0] === bindingRowsBefore[0][0] || bindingRowsAfter[1][0] !== bindingRowsBefore[0][0]) {
  throw new Error('drag did not move the binding row: ' + JSON.stringify({ before: bindingRowsBefore, after: bindingRowsAfter }))
}
if (!textOf(tree).includes('page.apply.unsaved')) throw new Error('drag did not mark the binding draft dirty')
// The handle keeps a keyboard path: ↑ moves the focused row back within its group.
const movedHandles = findAll(tree, (node) => node.props && node.props.className === 'cp-drag')
movedHandles[1].props.onKeyDown({ key: 'ArrowUp', preventDefault() {} })
await settle()
tree = page.tree()
const bindingRowsRestored = bindingRowValues(tree)
if (bindingRowsRestored[0][0] !== bindingRowsBefore[0][0] || bindingRowsRestored[1][0] !== bindingRowsBefore[1][0]) {
  throw new Error('keyboard reorder did not restore the row: ' + JSON.stringify(bindingRowsRestored))
}
const wildcardInput = findAll(tree, (node) => node.type === 'input' && node.props.value === 'deepseek-flash')[0]
wildcardInput.props.onChange({ target: { value: '*' } })
await settle()
tree = page.tree()
if (!textOf(tree).includes('bindings.invalid')) throw new Error('shadowed binding row was not marked')
const invalidBadges = findAll(tree, (node) => node.props && node.props.className === 'cp-badge warn' && textOf(node) === 'bindings.invalid')
if (invalidBadges.length === 0) throw new Error('shadowed binding badge missing')
if (!textOf(tree).includes('page.tab.entries') || textOf(tree).includes('page.tab.workspaces')) throw new Error('old bindings tabs survived')
const backToEntries = findAll(tree, (node) => node.type === 'button' && textOf(node) === 'page.tab.entries')[0]
backToEntries.props.onClick()
await settle()
tree = page.tree()

const groupLabels = (value) => findAll(value, (node) => node.props && node.props.className === 'cp-group-head').map((node) => textOf(node.children && node.children[1] ? node.children[1] : node))
const orderBefore = groupLabels(tree)
// MCP entries from different servers must be separate groups, and each group
// has a select-all control that does not also collapse the group.
const mcpHeads = findAll(tree, (node) => node.props && node.props.className === 'cp-group-head' && textOf(node).includes('origin.mcpText'))
if (mcpHeads.length < 2) throw new Error('MCP servers were not split into separate groups: ' + JSON.stringify(groupLabels(tree)))
const mcpGroup = findAll(tree, (node) => node.props && node.props.className === 'cp-group' && textOf(node).includes('origin.mcpText'))[0]
const groupSelect = findAll(mcpGroup, (node) => node.type === 'button' && (textOf(node) === 'entries.groupEnableAll' || textOf(node) === 'entries.groupDisableAll'))[0]
if (!groupSelect) throw new Error('group select-all button missing')
const toggledToEnable = textOf(groupSelect) === 'entries.groupDisableAll'
groupSelect.props.onClick()
await settle()
tree = page.tree()
const selectedMcpHead = findAll(tree, (node) => node.props && node.props.className === 'cp-group-head' && textOf(node).includes('origin.mcpText'))[0]
if (!selectedMcpHead || textOf(selectedMcpHead).includes('▸')) throw new Error('group select-all also collapsed the group')
if (!textOf(tree).includes(toggledToEnable ? 'entries.groupEnableAll' : 'entries.groupDisableAll')) throw new Error('group select-all did not toggle the group')
if (!textOf(tree).includes('page.apply.unsaved')) throw new Error('group select-all did not mark the page dirty')
const firstToggle = findAll(tree, (node) => node.type === 'button' && node.props.role === 'switch')[0]
if (!firstToggle) throw new Error('entry toggle missing')
firstToggle.props.onClick()
await settle()
tree = page.tree()
const orderAfter = groupLabels(tree)
if (JSON.stringify(orderBefore) !== JSON.stringify(orderAfter)) throw new Error('toggling reordered groups: ' + JSON.stringify({ orderBefore, orderAfter }))

const overviewTab = findAll(tree, (node) => node.type === 'button' && textOf(node) === 'page.tab.overview')[0]
if (!overviewTab) throw new Error('overview tab missing')
overviewTab.props.onClick()
await settle()
tree = page.tree()
if (!textOf(tree).includes('overview.total') || !textOf(tree).includes('overview.sections') || !textOf(tree).includes('overview.tools')) throw new Error('overview estimate missing')
if (textOf(tree).includes('overview.hostSystem') || textOf(tree).includes('overview.window')) throw new Error('overview still shows host/session info')
const entriesTab = findAll(tree, (node) => node.type === 'button' && textOf(node) === 'page.tab.entries')[0]
entriesTab.props.onClick()
await settle()
tree = page.tree()

const contextsPill = findAll(tree, (node) => node.type === 'button' && textOf(node).startsWith('channel.contexts'))[0]
if (!contextsPill) throw new Error('channel pill missing')
contextsPill.props.onClick()
await settle()
tree = page.tree()
if (!textOf(tree).includes('working-directory:current')) throw new Error('contexts channel did not render its rows')
if (textOf(tree).includes('harness:identity')) throw new Error('channel filter kept a section row')
if (!textOf(tree).includes('page.apply.unsaved')) throw new Error('draft did not mark the page dirty')
page.unmount()

// --- client: a branch created from a pending draft applies that draft ----------
const clientDraftRootProfile = {
  id: 'draft-src', label: 'Draft source', description: '',
  sections: { mode: 'all', names: [], replace: {} },
  contexts: { mode: 'all', names: [], replace: {} },
  skills: { mode: 'all', names: [], replace: {} },
  tools: { mode: 'all', names: [], replace: {} },
  prompt: { prefix: '', suffix: '' },
}
if (!(await call('save-profile', { profile: clientDraftRootProfile })).ok) throw new Error('draft source save failed')
page = mount(pageComponent, {})
await settle()
await waitForUi((currentTree) => textOf(currentTree).includes('page.tab.entries'), 'draft page did not load')
openProfileTree()
await settle()
const clientDraftPick = findAll(profileRow('draft-src'), (node) => node.type === 'button' && node.props.role === 'treeitem')[0]
if (!clientDraftPick) throw new Error('draft source tree row missing')
clientDraftPick.props.onClick()
await settle()
let clientDraftTree = page.tree()
const clientDraftRow = findAll(clientDraftTree, (node) => node.props && node.props.className === 'cp-row' && textOf(node).includes('channel.sections'))[0]
if (!clientDraftRow) throw new Error('no section row for the draft branch test')
const clientDraftSwitch = findAll(clientDraftRow, (node) => node.type === 'button' && node.props.role === 'switch')[0]
const clientDraftName = findAll(clientDraftRow, (node) => node.props && node.props.className === 'cp-name')[0]
if (!clientDraftSwitch || !clientDraftName) throw new Error('draft row controls missing')
const clientDraftEntry = textOf(clientDraftName)
const clientDraftWasOn = clientDraftSwitch.props['aria-checked'] === true
clientDraftSwitch.props.onClick()
await settle()
if (!textOf(page.tree()).includes('page.apply.unsaved')) throw new Error('draft toggle did not mark the page dirty')
await clickProfileAction('draft-src', '↳')
await settle()
clientDraftTree = page.tree()
if (!textOf(clientDraftTree).includes('page.apply.unsaved')) throw new Error('source draft disappeared after branch creation')
const clientDraftResult = await call('state', {})
const clientDraftSourceState = clientDraftResult.value.profiles.find((entry) => entry.id === 'draft-src')
const clientDraftBranchState = clientDraftResult.value.profiles.find((entry) => entry.id === 'draft-src-1')
if (!clientDraftSourceState || !clientDraftBranchState) throw new Error('draft branch was not created: ' + clientDraftResult.value.profiles.map((entry) => entry.id).join(','))
if (clientDraftSourceState.sections.mode !== 'all' || clientDraftSourceState.sections.names.length !== 0) throw new Error('source draft was applied unexpectedly: ' + JSON.stringify(clientDraftSourceState.sections))
if (clientDraftBranchState.parentId !== 'draft-src') throw new Error('draft branch parentId is wrong: ' + clientDraftBranchState.parentId)
if (clientDraftBranchState.sections.names.includes(clientDraftEntry) !== clientDraftWasOn) throw new Error('draft branch did not copy the pending toggle: ' + JSON.stringify(clientDraftBranchState.sections))
page.unmount()
if (!(await call('delete-profile', { id: 'draft-src' })).ok) throw new Error('draft branch cleanup failed')
console.log('CLIENT BRANCH DRAFT OK', clientDraftEntry)

// Re-stage session-test under the toolset profile so the session view has a
// capture whose profile matches the selected draft. The host resolves tools and
// assembles the prompt before agent/pre-step, so the test follows that order.
await call('set-session', { session: 'session-test', profile: 'toolset' })
const stepTools = { declarations: [{ name: 'run_code' }, { name: 'pwsh' }] }
await rawWaterfall(assembly, { ...context, toolStep: stepTools }, async () => assembly)
await pre({ step: 30, messages: [], modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({
  kind: 'enter',
  messages: [{ source: { kind: 'runtime-context' }, content: 'step 30 context' }],
}))
emitStepStart(session)
const stagedState = await call('state', { session: 'session-test' })
const stagedConditional = stagedState.value.capture.tools.find((row) => row.name === 'conditional_tool')
if (!stagedConditional || stagedConditional.on !== false || stagedConditional.present !== true || stagedConditional.blocked !== false) {
  throw new Error('conditional tool was not marked not-included: ' + JSON.stringify(stagedConditional))
}

// The conversation-view tab shows the live session's own capture: rows the
// session sent, rows the profile disabled, and global entries it never had.
const sessionView = mount(sessionViewComponent, { sessionId: 'session-test' })
await settle()
await waitForTree(() => sessionView.tree(), (currentTree) => textOf(currentTree).includes('sessionView.title'), 'session view did not load')
tree = sessionView.tree()
if (!textOf(tree).includes('sessionView.title')) throw new Error('session view did not render')
if (!textOf(tree).includes('entries.visibleChars')) throw new Error('session view did not show the visible character total')
if (!textOf(tree).includes('sessionView.status.on')) throw new Error('session view lost enabled rows')
if (!textOf(tree).includes('sessionView.status.off')) throw new Error('session view lost disabled rows')
if (!textOf(tree).includes('sessionView.status.absent')) throw new Error('session view lost not-included rows')
if (!textOf(tree).includes('channel.messages')) throw new Error('session view lost the session-injection channel')
if (!textOf(tree).includes('origin.message')) throw new Error('session view lost the session-injection origin')
if (!textOf(tree).includes('origin.presetText')) throw new Error('session view lost the agent-preset origin')
sessionView.unmount()
const restoredDefault = await call('set-default', { id: previousDefault })
if (!restoredDefault.ok) throw new Error('page default restore failed')

// --- client: a save in flight preserves edits made after submission -----------
const clientSaveProfile = { ...profile, id: 'client-save', label: 'Client save', messages: { mode: 'all', names: [], replace: {} } }
if (!(await call('save-profile', { profile: clientSaveProfile })).ok) throw new Error('client save fixture failed')
let releaseClientApply = null
rpcHandler = (channel, endpoint, payload) => {
  if (endpoint === 'apply') {
    return new Promise((resolve) => {
      releaseClientApply = () => { call('apply', payload || {}).then(resolve) }
    })
  }
  return call(endpoint, payload || {})
}
page = mount(pageComponent, {})
await settle()
await waitForUi((currentTree) => textOf(currentTree).includes('page.tab.entries'), 'client save page did not load')
await selectProfile('client-save')
await settle()
const toggleEntryRow = (name) => {
  const row = entryRow(name)
  if (!row) throw new Error('entry row missing: ' + name)
  const toggle = entrySwitch(row)
  if (!toggle) throw new Error('entry toggle missing: ' + name)
  toggle.props.onClick()
}
toggleEntryRow('time-context')
await settle()
const applyButton = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'page.apply.apply')[0]
if (!applyButton) throw new Error('apply button missing for in-flight save test')
applyButton.props.onClick()
await settle()
if (typeof releaseClientApply !== 'function') throw new Error('apply RPC was not intercepted')
toggleEntryRow('agent-instructions')
await settle()
releaseClientApply()
const midSavedProfile = await waitForValue(
  async () => (await call('state', {})).value.profiles.find((entry) => entry.id === 'client-save'),
  (profileEntry) => profileEntry && profileEntry.messages.names.includes('time-context'),
  'first save did not persist the submitted draft',
)
await settle()
if (!textOf(page.tree()).includes('page.apply.unsaved')) {
  throw new Error('an edit made during save was cleared when the response arrived')
}
if (midSavedProfile.messages.names.includes('agent-instructions')) {
  throw new Error('in-flight edit was already included in the first request')
}
rpcHandler = (channel, endpoint, payload) => call(endpoint, payload || {})
const applyAgain = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'page.apply.apply')[0]
if (!applyAgain) throw new Error('apply button missing after first save')
applyAgain.props.onClick()
const finalSavedProfile = await waitForValue(
  async () => (await call('state', {})).value.profiles.find((entry) => entry.id === 'client-save'),
  (profileEntry) => profileEntry && profileEntry.messages.names.includes('agent-instructions'),
  'edit made during save was lost on the next apply',
)
await waitForUi(
  (currentTree) => !textOf(currentTree).includes('page.apply.unsaved'),
  'drafts were not cleared after the second save',
)
if (textOf(page.tree()).includes('page.apply.unsaved')) throw new Error('drafts were not cleared after the second save')
page.unmount()
console.log('CLIENT INFLIGHT DRAFT OK')

// --- client: a remote delete cannot redirect an open drawer to another preset --
const drawerOther = { ...profile, id: 'client-other', label: 'Client other', sections: { mode: 'all', names: [], replace: {} }, contexts: { mode: 'all', names: [], replace: {} } }
if (!(await call('save-profile', { profile: drawerOther })).ok) throw new Error('drawer fixture save failed')
await call('rescan', {})
const defaultBeforeDrawer = (await call('state', {})).value.profiles.find((entry) => entry.id === 'default')
rpcHandler = (channel, endpoint, payload) => call(endpoint, payload || {})
page = mount(pageComponent, {})
await settle()
await waitForUi((currentTree) => textOf(currentTree).includes('page.tab.entries'), 'drawer page did not load')
await selectProfile('client-other')
await settle()
const identityRow = entryRow('harness:identity')
if (!identityRow) throw new Error('drawer fixture row missing')
const editLink = findAll(identityRow, (node) => node.type === 'button' && textOf(node) === 'entries.action.edit')[0]
if (!editLink) throw new Error('drawer edit link missing')
editLink.props.onClick()
await waitForUi(
  () => findAll(page.tree(), (node) => node.type === 'textarea' && String(node.props && node.props.className || '').includes('cp-textarea')).length > 0,
  'drawer textarea missing',
)
let drawerTextarea = findAll(page.tree(), (node) => node.type === 'textarea' && String(node.props && node.props.className || '').includes('cp-textarea'))[0]
if (!drawerTextarea) {
  const drawerNodes = findAll(page.tree(), (node) => node.props && String(node.props.className || '').includes('cp-drawer'))
  throw new Error('drawer textarea missing: ' + JSON.stringify({ drawers: drawerNodes.length, loading: textOf(page.tree()).includes('drawer.loading'), missing: textOf(page.tree()).includes('drawer.missing'), hint: textOf(page.tree()).includes('drawer.hint'), gone: textOf(page.tree()).includes('drawer.targetGone'), tail: textOf(page.tree()).slice(-500) }))
}
drawerTextarea.props.onChange({ target: { value: 'content for other' } })
await settle()
const drawerDelete = await call('delete-profile', { id: 'client-other' })
if (!drawerDelete.ok) throw new Error('drawer fixture delete failed: ' + JSON.stringify(drawerDelete.error))
const refreshButton = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'page.refresh')[0]
if (!refreshButton) throw new Error('page refresh button missing')
let refreshCompleted = false
const previousRefreshHandler = rpcHandler
rpcHandler = async (channel, endpoint, payload) => {
  const result = await call(endpoint, payload || {})
  if (endpoint === 'state') refreshCompleted = true
  return result
}
refreshButton.props.onClick()
await waitForValue(async () => refreshCompleted, Boolean, 'refresh did not complete')
refreshCompleted = false
await settle()
const drawerAfterDelete = page.tree()
drawerTextarea = findAll(drawerAfterDelete, (node) => node.type === 'textarea' && String(node.props && node.props.className || '').includes('cp-textarea'))[0]
if (!drawerTextarea || drawerTextarea.props.value !== 'content for other' || drawerTextarea.props.readOnly === true) {
  throw new Error('drawer lost its edited text after the target disappeared: ' + JSON.stringify(drawerTextarea && drawerTextarea.props))
}
const stageButton = findAll(drawerAfterDelete, (node) => node.type === 'button' && textOf(node) === 'drawer.stage')[0]
if (!stageButton || stageButton.props.disabled === true) throw new Error('drawer stage button was disabled for a deleted target')
if (stageButton.props.onClick) stageButton.props.onClick()
await settle()
if (!textOf(page.tree()).includes('page.apply.unsaved')) throw new Error('deleted drawer target edit was not staged')
const defaultAfterDrawer = (await call('state', {})).value.profiles.find((entry) => entry.id === 'default')
if (JSON.stringify(defaultAfterDrawer.sections) !== JSON.stringify(defaultBeforeDrawer.sections)) {
  throw new Error('deleted drawer target polluted the default profile')
}
const applyRecreated = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'page.apply.apply')[0]
if (!applyRecreated) throw new Error('apply button missing for recreated target')
applyRecreated.props.onClick()
const recreated = await waitForValue(
  async () => (await call('state', {})).value.profiles.find((entry) => entry.id === 'client-other'),
  (entry) => entry && entry.sections && entry.sections.replace && entry.sections.replace['harness:identity'] === 'content for other',
  'deleted drawer target was not recreated on apply',
)
if (!recreated) throw new Error('recreated profile missing')
rpcHandler = previousRefreshHandler
await settle()
await call('delete-profile', { id: 'client-other' })
page.unmount()
console.log('CLIENT DRAWER RECREATE OK')

// --- client: binding edits submit a plain full table without conflict tokens --
const baselineSnapshot = (await call('state', {})).value
const bindingPayloads = []
let releaseBindingApply = null
rpcHandler = (channel, endpoint, payload) => {
  if (endpoint === 'apply') {
    bindingPayloads.push(payload)
    if (bindingPayloads.length === 1) {
      return new Promise((resolve) => {
        releaseBindingApply = () => resolve({
          ok: true,
          value: {
            ...baselineSnapshot,
            bindings: [...baselineSnapshot.bindings, { id: 'other-panel', workspace: '', model: 'other-model', profile: 'default' }],
          },
        })
      })
    }
    return Promise.resolve({ ok: true, value: baselineSnapshot })
  }
  return call(endpoint, payload || {})
}
page = mount(pageComponent, {})
await settle()
await waitForUi((currentTree) => textOf(currentTree).includes('page.tab.entries'), 'binding page did not load')
const clientBindingsTab = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'page.tab.bindings')[0]
if (!clientBindingsTab) throw new Error('bindings tab missing for baseline test')
clientBindingsTab.props.onClick()
await settle()
const addBindingButton = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'common.add')[0]
if (!addBindingButton) throw new Error('binding add button missing')
addBindingButton.props.onClick()
await settle()
const bindingApplyButton = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'page.apply.apply')[0]
if (!bindingApplyButton) throw new Error('binding apply button missing')
bindingApplyButton.props.onClick()
await settle()
if (!bindingPayloads[0] || bindingPayloads[0].format !== 'unified' || !Array.isArray(bindingPayloads[0].bindings) || 'bindingsBaseRev' in bindingPayloads[0]) {
  throw new Error('client binding apply did not send a plain unified table: ' + JSON.stringify(bindingPayloads[0]))
}
if (typeof releaseBindingApply !== 'function') throw new Error('client binding apply was not intercepted')
// Edit the binding draft while the first apply is in flight, and have the
// response snapshot carry another writer's newer table:
const inflightAdd = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'common.add')[0]
if (!inflightAdd) throw new Error('binding add button missing during in-flight save')
inflightAdd.props.onClick()
await settle()
releaseBindingApply()
await settle(20)
if (!textOf(page.tree()).includes('page.apply.unsaved')) throw new Error('in-flight binding edit was cleared by the save response')
const secondBindingApply = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'page.apply.apply')[0]
if (!secondBindingApply) throw new Error('binding apply button missing after in-flight save')
secondBindingApply.props.onClick()
await settle(20)
if (bindingPayloads.length < 2 || 'bindingsBaseRev' in bindingPayloads[1] || bindingPayloads[1].bindings.length <= bindingPayloads[0].bindings.length) {
  throw new Error('in-flight binding edit was not submitted with the local table: ' + JSON.stringify(bindingPayloads))
}
page.unmount()
rpcHandler = (channel, endpoint, payload) => call(endpoint, payload || {})
console.log('CLIENT BINDING TABLE OK')

// --- client: export current/all profiles and import a profile tree -----------
const shareRootProfile = {
  ...profile,
  id: 'share-root',
  label: 'Share root',
  sections: { mode: 'except', names: ['tool:read', 'harness:identity'], replace: {} },
  prompt: { prefix: 'ROOT PREFIX', suffix: '' },
}
const shareChildProfile = {
  ...shareRootProfile,
  id: 'share-root-1',
  label: 'Share child',
  parentId: 'share-root',
  sections: { mode: 'except', names: ['harness:identity'], replace: {} },
  own: { sections: ['tool:read'], contexts: [], skills: [], tools: [], messages: [] },
  prompt: { prefix: 'CHILD PREFIX', suffix: '' },
}
const shareGrandchildProfile = {
  ...shareChildProfile,
  id: 'share-root-1-1',
  label: 'Share grandchild',
  parentId: 'share-root-1',
  sections: { mode: 'all', names: [], replace: {} },
  own: { sections: ['harness:identity'], contexts: [], skills: [], tools: [], messages: [] },
  prompt: { prefix: 'GRANDCHILD PREFIX', suffix: '' },
}
for (const item of [shareRootProfile, shareChildProfile, shareGrandchildProfile]) {
  const savedShare = await call('save-profile', { profile: item })
  if (!savedShare.ok) throw new Error('share fixture save failed: ' + JSON.stringify(savedShare.error))
}
const mountSharePage = async () => {
  page = mount(pageComponent, {})
  await settle()
  await waitForUi((currentTree) => textOf(currentTree).includes('page.tab.entries'), 'share page did not load')
  await settle()
}
const draftShareRootPrefix = async () => {
  const shareSettingsButton = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'entries.settings')[0]
  if (!shareSettingsButton) throw new Error('share settings button missing')
  shareSettingsButton.props.onClick()
  await settle()
  const sharePrefixInput = findAll(page.tree(), (node) => node.type === 'textarea' && node.props.value === 'ROOT PREFIX')[0]
  if (!sharePrefixInput) throw new Error('share prefix field missing')
  sharePrefixInput.props.onChange({ target: { value: 'ROOT DRAFT PREFIX' } })
  await settle()
  if (!textOf(page.tree()).includes('page.apply.unsaved')) throw new Error('share prefix draft did not mark the page dirty')
}
const shareDialogNode = () => findAll(page.tree(), (node) => node.props && node.props.role === 'dialog')[0] || null
const exportTextarea = () => {
  const dialog = shareDialogNode()
  if (!dialog) return null
  return findAll(dialog, (node) => node.type === 'textarea' && node.props.readOnly === true)[0] || null
}
const clickExport = async (buttonText, message) => {
  const button = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === buttonText)[0]
  if (!button) throw new Error(buttonText + ' button missing')
  button.props.onClick()
  await waitForUi(() => exportTextarea() !== null, message)
  return exportTextarea().props.value
}
await mountSharePage()
await selectProfile('share-root')
await draftShareRootPrefix()
const singleShareText = await clickExport('entries.export', 'single export dialog did not open')
const singleShareDoc = JSON.parse(singleShareText)
if (singleShareDoc.version !== 1 || !singleShareDoc.profile || singleShareDoc.profiles !== undefined) {
  throw new Error('single export format changed: ' + JSON.stringify({ version: singleShareDoc.version, keys: Object.keys(singleShareDoc) }))
}
if (singleShareDoc.profile.id !== 'share-root' || singleShareDoc.profile.prompt.prefix !== 'ROOT DRAFT PREFIX') {
  throw new Error('single export did not include the current draft: ' + JSON.stringify(singleShareDoc.profile))
}
page.unmount()
await mountSharePage()
await selectProfile('share-root-1')
const branchTreeText = await clickExport('entries.exportAll', 'branch export-all dialog did not open')
const branchTreeDoc = JSON.parse(branchTreeText)
if (branchTreeDoc.version !== 2 || !Array.isArray(branchTreeDoc.profiles) || branchTreeDoc.profiles.length !== 2) {
  throw new Error('branch export-all did not produce a two-profile tree: ' + JSON.stringify(branchTreeDoc))
}
const branchRoot = branchTreeDoc.profiles[0]
const branchChild = branchTreeDoc.profiles[1]
if (branchRoot.id !== 'share-root-1' || branchRoot.parentId !== null || branchRoot.own !== undefined
  || branchRoot.prompt.prefix !== 'CHILD PREFIX'
  || JSON.stringify(branchRoot.sections.names) !== JSON.stringify(['harness:identity'])) {
  throw new Error('selected branch was not flattened into a standalone export root: ' + JSON.stringify(branchRoot))
}
if (branchChild.id !== 'share-root-1-1' || branchChild.parentId !== 'share-root-1'
  || branchChild.own !== undefined
  || JSON.stringify(branchChild.sections.names) !== JSON.stringify([])
  || branchChild.prompt.prefix !== 'GRANDCHILD PREFIX') {
  throw new Error('branch export-all did not preserve the independent child config: ' + JSON.stringify(branchChild))
}
page.unmount()
await mountSharePage()
await selectProfile('share-root')
await draftShareRootPrefix()
const treeExportText = await clickExport('entries.exportAll', 'tree export-all dialog did not open')
const treeExportDoc = JSON.parse(treeExportText)
if (treeExportDoc.version !== 2 || treeExportDoc.profiles.length !== 3) {
  throw new Error('export-all did not include the whole subtree: ' + JSON.stringify(treeExportDoc))
}
const [treeRoot, treeChild, treeGrandchild] = treeExportDoc.profiles
if (treeRoot.id !== 'share-root' || treeRoot.parentId !== null || treeRoot.own !== undefined
  || treeRoot.prompt.prefix !== 'ROOT DRAFT PREFIX'
  || JSON.stringify(treeRoot.sections.names) !== JSON.stringify(['tool:read', 'harness:identity'])) {
  throw new Error('export-all root draft or flattening wrong: ' + JSON.stringify(treeRoot))
}
if (treeChild.id !== 'share-root-1' || treeChild.parentId !== 'share-root'
  || treeChild.own !== undefined || JSON.stringify(treeChild.sections.names) !== JSON.stringify(['harness:identity'])
  || treeGrandchild.id !== 'share-root-1-1' || treeGrandchild.parentId !== 'share-root-1'
  || treeGrandchild.own !== undefined || treeGrandchild.sections.mode !== 'all') {
  throw new Error('export-all lost branch edges or independent configs: ' + JSON.stringify([treeChild, treeGrandchild]))
}
if (treeExportDoc.profiles.some((item) => item.id === 'default' || item.id === 'profile-1')) {
  throw new Error('export-all leaked an unrelated profile')
}
page.unmount()
const beforeShareImport = (await call('state', {})).value
const existingShareIds = new Set(beforeShareImport.profiles.map((item) => item.id))
let expectedImportedRoot = 'imported'
for (let n = 2; existingShareIds.has(expectedImportedRoot); n += 1) expectedImportedRoot = 'imported' + n
const importTextarea = () => findAll(page.tree(), (node) => node.type === 'textarea' && node.props.readOnly !== true)[0] || null
const importSharePayload = async (text) => {
  const importButton = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'entries.import')[0]
  if (!importButton) throw new Error('import button missing')
  importButton.props.onClick()
  await waitForUi((currentTree) => textOf(currentTree).includes('share.importHint'), 'import dialog did not open')
  if (!importTextarea()) throw new Error('import textarea missing')
  importTextarea().props.onChange({ target: { value: text } })
  await settle()
  const importAction = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'share.importAction')[0]
  if (!importAction) throw new Error('import action missing')
  importAction.props.onClick()
}
await mountSharePage()
await importSharePayload(treeExportText)
const importedShareState = await waitForValue(
  async () => (await call('state', {})).value,
  (value) => value.profiles.some((item) => item.id === expectedImportedRoot),
  'imported profile tree was not persisted',
)
await settle()
const importedRoot = importedShareState.profiles.find((item) => item.id === expectedImportedRoot)
const importedChild = importedShareState.profiles.find((item) => item.parentId === expectedImportedRoot)
const importedGrandchild = importedChild
  ? importedShareState.profiles.find((item) => item.parentId === importedChild.id)
  : null
if (!importedRoot || !importedChild || !importedGrandchild) {
  throw new Error('imported tree lost a profile: ' + JSON.stringify(importedShareState.profiles.filter((item) => item.id.startsWith(expectedImportedRoot))))
}
if (importedRoot.label !== 'Share root' + 'entries.importedSuffix'
  || importedChild.label !== 'Share child'
  || importedGrandchild.label !== 'Share grandchild') {
  throw new Error('imported labels wrong: ' + JSON.stringify([importedRoot.label, importedChild.label, importedGrandchild.label]))
}
if (importedRoot.prompt.prefix !== 'ROOT DRAFT PREFIX'
  || importedChild.prompt.prefix !== 'CHILD PREFIX'
  || importedGrandchild.prompt.prefix !== 'GRANDCHILD PREFIX') {
  throw new Error('imported tree lost profile drafts')
}
if (importedRoot.own !== undefined
  || JSON.stringify(importedRoot.sections.names) !== JSON.stringify(['tool:read', 'harness:identity'])
  || importedChild.own !== undefined
  || JSON.stringify(importedChild.sections.names) !== JSON.stringify(['harness:identity'])
  || importedGrandchild.own !== undefined
  || importedGrandchild.sections.mode !== 'all') {
  throw new Error('imported tree did not preserve independent configs: ' + JSON.stringify([importedRoot, importedChild, importedGrandchild]))
}
console.log('CLIENT EXPORT/IMPORT TREE OK', JSON.stringify({ root: importedRoot.id, child: importedChild.id, grandchild: importedGrandchild.id }))
page.unmount()
const existingSingleIds = new Set((await call('state', {})).value.profiles.map((item) => item.id))
let expectedSingleRoot = 'imported'
for (let n = 2; existingSingleIds.has(expectedSingleRoot); n += 1) expectedSingleRoot = 'imported' + n
await mountSharePage()
await importSharePayload(singleShareText)
const singleImportedState = await waitForValue(
  async () => (await call('state', {})).value,
  (value) => value.profiles.some((item) => item.id === expectedSingleRoot),
  'imported v1 profile was not persisted',
)
const importedSingle = singleImportedState.profiles.find((item) => item.id === expectedSingleRoot)
if (!importedSingle || importedSingle.label !== 'Share root' + 'entries.importedSuffix'
  || importedSingle.prompt.prefix !== 'ROOT DRAFT PREFIX' || importedSingle.parentId !== null || importedSingle.own !== undefined
  || singleImportedState.profiles.some((item) => item.parentId === expectedSingleRoot)) {
  throw new Error('v1 single-profile import regressed: ' + JSON.stringify(importedSingle))
}
page.unmount()
if (!(await call('delete-profile', { id: expectedImportedRoot })).ok) throw new Error('imported tree cleanup failed')
if (!(await call('delete-profile', { id: expectedSingleRoot })).ok) throw new Error('imported single cleanup failed')
if (!(await call('delete-profile', { id: 'share-root' })).ok) throw new Error('share fixture cleanup failed')

const chip = mount(chipComponent, { sessionId: 'session-test' })
await settle()
await waitForTree(() => chip.tree(), (currentTree) => findAll(currentTree, (node) => node.type === 'button' && node.props['aria-haspopup'] === 'menu').length > 0, 'chip did not load')
tree = chip.tree()
const chipButton = findAll(tree, (node) => node.type === 'button' && node.props['aria-haspopup'] === 'menu')[0]
if (!chipButton) throw new Error('chip button missing')
if (!textOf(chipButton).includes('chip.label')) throw new Error('chip label missing: ' + textOf(chipButton))
chipButton.props.onClick()
await settle()
tree = chip.tree()
const menu = findAll(tree, (node) => node.props && node.props.role === 'menu')[0]
if (!menu) throw new Error('chip menu did not open')
if (!textOf(menu).includes('chip.session')) throw new Error('chip menu lost its session line')
if (!textOf(menu).includes('Batched A')) throw new Error('chip menu lost the profile list: ' + textOf(menu))
const normalChipRpc = rpcHandler
const choiceA = () => findAll(chip.tree(), (node) => node.props?.role === 'menuitemradio' && textOf(node).includes('Batched A'))[0]
let chipWriteAttempts = 0
rpcHandler = async () => {
  chipWriteAttempts += 1
  return { ok: false, error: { code: 'context-presets/lock-io', message: 'PRIVATE_STORAGE_ERROR' } }
}
choiceA().props.onClick()
choiceA().props.onClick()
await settle()
if (chipWriteAttempts !== 1 || !choiceA() || choiceA().props['aria-disabled'] || choiceA().props['aria-checked']
  || !findAll(chip.tree(), (node) => node.props?.role === 'alert' && textOf(node) === 'chip.switchFailed').length
  || textOf(chip.tree()).includes('PRIVATE_STORAGE_ERROR')) throw new Error('chip failed write was not visibly retryable')
rpcHandler = normalChipRpc
choiceA().props.onClick()
await waitForTree(() => chip.tree(), (root) => !findAll(root, (node) => node.props?.role === 'menu').length, 'chip stayed open after successful retry')
if ((await call('state', { session: 'session-test', view: 'chip' })).value.sessionProfile !== 'batched-a') throw new Error('chip retry was not persisted')
chip.unmount()

// Independent store notifications drive retry, never the rejected promise.
// Keep writes serialized even if the next model changes while a sync is slow.
{
  let model = 'first'
  let notify
  chipDirectory = { store: {
    getSnapshot: () => ({ current: { provider: 'test', model } }),
    subscribe(fn) { notify = fn; return () => { notify = null } },
  } }
  const requests = []
  rpcHandler = (channel, endpoint, payload) => new Promise((resolve) => {
    requests.push({ endpoint, model: payload.selection?.model, resolve })
  })
  const syncChip = mount(chipComponent, { sessionId: 'session-sync' })
  const fail = { ok: false, error: { code: 'context-presets/write-io', message: 'PRIVATE_SYNC_ERROR' } }
  const ok = (label) => ({ ok: true, value: { profiles: [{ id: 'p', label }], resolved: 'p' } })
  notify()
  if (requests.length !== 1 || requests[0].endpoint !== 'sync-selection') throw new Error('duplicate initial chip sync')
  requests[0].resolve(fail)
  await settle()
  if (requests.length !== 2 || requests[1].endpoint !== 'state' || requests[1].model !== undefined
    || !textOf(syncChip.tree()).includes('!') || textOf(syncChip.tree()).includes('chip.pendingSend')) {
    throw new Error('first sync failure should show a warning and only read saved choices')
  }
  requests.pop().resolve(ok('saved'))
  await settle()
  findAll(syncChip.tree(), (node) => node.props?.['aria-haspopup'] === 'menu')[0].props.onClick()
  await settle()
  if (!textOf(syncChip.tree()).includes('saved') || !textOf(syncChip.tree()).includes('chip.syncFailed')) throw new Error('fallback read hid the sync warning or retry choices')
  notify()
  if (requests[1]?.endpoint !== 'sync-selection') throw new Error('failed model sync was marked successful')
  requests[1].resolve(ok('first'))
  await settle()
  notify()
  if (requests[2]?.endpoint !== 'state' || textOf(syncChip.tree()).includes('!')) throw new Error('confirmed model did not return to pure reads')
  requests[2].resolve(ok('first'))
  await settle()
  model = 'slow'; notify()
  model = 'skipped'; notify()
  model = 'first'; notify()
  if (requests.length !== 4 || requests[3].model !== 'slow') throw new Error('chip sent competing model writes')
  requests[3].resolve(ok('STALE'))
  await settle()
  if (requests[4]?.endpoint !== 'sync-selection' || requests[4].model !== 'first') throw new Error('chip lost the newer model selection')
  if (textOf(syncChip.tree()).includes('STALE')) throw new Error('chip displayed a stale sync response')
  requests[4].resolve(fail)
  await settle()
  notify()
  requests[5].resolve(fail)
  await settle()
  notify()
  if (requests[5].endpoint !== 'sync-selection' || requests[6]?.endpoint !== 'state'
    || !textOf(syncChip.tree()).includes('chip.syncFailed')) throw new Error('chip failed to bound retries or lost the failure indicator')
  requests[6].resolve(ok('first'))
  await settle()
  syncChip.unmount()
  if (notify !== null) throw new Error('chip model subscription leaked')
  chipDirectory = null
  rpcHandler = normalChipRpc
}
console.log('CHIP WRITE FEEDBACK + SYNC RETRY OK')

// --- client: stale drafts cannot overwrite deleted or reused profile ids ----
const makeClientProfile = (id, label, extra = {}) => ({
  id, label, description: '',
  sections: { mode: 'all', names: [], replace: {} },
  contexts: { mode: 'all', names: [], replace: {} },
  skills: { mode: 'all', names: [], replace: {} },
  tools: { mode: 'all', names: [], replace: {} },
  messages: { mode: 'all', names: [], replace: {} },
  prompt: { prefix: '', suffix: '' },
  ...extra,
})
const conflictProfile = {
  ...makeClientProfile('client-conflict-reuse', 'Conflict reuse'),
  prompt: { prefix: 'ORIGINAL PREFIX', suffix: '' },
}
if (!(await call('save-profile', { profile: conflictProfile })).ok) throw new Error('conflict fixture save failed')
rpcHandler = (channel, endpoint, payload) => call(endpoint, payload || {})
page = mount(pageComponent, {})
await settle()
await waitForUi((currentTree) => textOf(currentTree).includes('page.tab.entries'), 'conflict page did not load')
await selectProfile('client-conflict-reuse')
await settle()
const conflictSettings = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'entries.settings')[0]
if (!conflictSettings) throw new Error('conflict settings button missing')
conflictSettings.props.onClick()
await settle()
let conflictTextarea = findAll(page.tree(), (node) => node.type === 'textarea' && String(node.props && node.props.className || '').includes('cp-textarea'))[0]
if (!conflictTextarea) throw new Error('conflict prefix textarea missing')
conflictTextarea.props.onChange({ target: { value: 'LOCAL DRAFT KEEP' } })
await settle()
if (!(await call('delete-profile', { id: 'client-conflict-reuse' })).ok) throw new Error('conflict delete failed')
const recreatedConflict = {
  ...makeClientProfile('client-conflict-reuse', 'Conflict recreated'),
  prompt: { prefix: 'SERVER REBUILT', suffix: '' },
}
if (!(await call('save-profile', { profile: recreatedConflict })).ok) throw new Error('conflict recreate failed')
findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'page.apply.apply')[0].props.onClick()
await waitForUi((currentTree) => !textOf(currentTree).includes('page.apply.unsaved'), 'reused profile draft was not applied')
let conflictTree = page.tree()
const conflictAfterReuse = (await call('state', {})).value.profiles.find((entry) => entry.id === 'client-conflict-reuse')
if (!conflictAfterReuse || conflictAfterReuse.label !== 'Conflict reuse' || conflictAfterReuse.prompt.prefix !== 'LOCAL DRAFT KEEP') {
  throw new Error('local draft did not overwrite the recreated profile: ' + JSON.stringify(conflictAfterReuse))
}
page.unmount()
if (!(await call('delete-profile', { id: 'client-conflict-reuse' })).ok) throw new Error('conflict cleanup failed')

const removedProfile = {
  ...makeClientProfile('client-conflict-removed', 'Conflict removed'),
  prompt: { prefix: 'ORIGINAL REMOVED', suffix: '' },
}
if (!(await call('save-profile', { profile: removedProfile })).ok) throw new Error('removed fixture save failed')
rpcHandler = (channel, endpoint, payload) => call(endpoint, payload || {})
page = mount(pageComponent, {})
await settle()
await waitForUi((currentTree) => textOf(currentTree).includes('page.tab.entries'), 'removed page did not load')
await selectProfile('client-conflict-removed')
await settle()
findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'entries.settings')[0].props.onClick()
await settle()
let removedTextarea = findAll(page.tree(), (node) => node.type === 'textarea' && String(node.props && node.props.className || '').includes('cp-textarea'))[0]
removedTextarea.props.onChange({ target: { value: 'REMOVED LOCAL DRAFT' } })
await settle()
if (!(await call('delete-profile', { id: 'client-conflict-removed' })).ok) throw new Error('removed fixture delete failed')
findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'page.apply.apply')[0].props.onClick()
await waitForUi((currentTree) => !textOf(currentTree).includes('page.apply.unsaved'), 'deleted profile draft was not applied')
conflictTree = page.tree()
const recreatedRemoved = (await call('state', {})).value.profiles.find((entry) => entry.id === 'client-conflict-removed')
if (!recreatedRemoved || recreatedRemoved.prompt.prefix !== 'REMOVED LOCAL DRAFT') {
  throw new Error('local draft did not recreate the deleted profile: ' + JSON.stringify(recreatedRemoved))
}
page.unmount()
rpcHandler = (channel, endpoint, payload) => call(endpoint, payload || {})
console.log('CLIENT PROFILE DRAFT UPSERT OK')

// --- client: resetting a conflicted binding draft keeps profile drafts ------
page = mount(pageComponent, {})
await settle()
await waitForUi((currentTree) => textOf(currentTree).includes('page.tab.entries'), 'binding discard page did not load')
const draftToggle = findAll(page.tree(), (node) => node.type === 'button' && node.props.role === 'switch' && !node.props.disabled)[0]
if (!draftToggle) throw new Error('binding discard fixture toggle missing')
draftToggle.props.onClick()
await settle()
findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'page.tab.bindings')[0].props.onClick()
await settle()
const bindingRowsBeforeDiscard = findAll(page.tree(), (node) => node.type === 'tr' && String(node.props && node.props.className || '').includes('cp-binding-row')).length
findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'common.add')[0].props.onClick()
await settle()
const bindingRowsAfterAdd = findAll(page.tree(), (node) => node.type === 'tr' && String(node.props && node.props.className || '').includes('cp-binding-row')).length
if (bindingRowsAfterAdd !== bindingRowsBeforeDiscard + 1) throw new Error('binding discard fixture did not add a binding row')
rpcHandler = (channel, endpoint, payload) => {
  if (endpoint === 'apply') {
    return Promise.resolve({ ok: false, error: { message: 'bindings changed on the server since they were loaded; discard the binding draft, then reapply your edits' } })
  }
  return call(endpoint, payload || {})
}
findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'page.apply.apply')[0].props.onClick()
await waitForUi((currentTree) => textOf(currentTree).includes('bindings changed on the server'), 'binding conflict error missing')
let discardTree = page.tree()
if (!textOf(discardTree).includes('page.apply.unsaved')) {
  throw new Error('binding discard fixture did not stage both kinds of edits')
}
const discardBindingsButton = findAll(discardTree, (node) => node.type === 'button' && textOf(node) === 'bindings.discard')[0]
if (!discardBindingsButton) throw new Error('discard bindings button missing')
discardBindingsButton.props.onClick()
await settle()
discardTree = page.tree()
if (textOf(discardTree).includes('bindings changed on the server')) throw new Error('binding conflict error survived discard')
if (!textOf(discardTree).includes('page.apply.unsaved')) {
  throw new Error('discarding binding draft also discarded profile drafts')
}
if (findAll(discardTree, (node) => node.type === 'tr' && String(node.props && node.props.className || '').includes('cp-binding-row')).length !== bindingRowsBeforeDiscard) {
  throw new Error('binding draft was not reset')
}
page.unmount()
rpcHandler = (channel, endpoint, payload) => call(endpoint, payload || {})
console.log('CLIENT BINDING DISCARD OK')

// --- client: session view dedupes message rows, risk badge, absent drawer, reset
const makeCaptureRow = (name, channel, extra = {}) => ({
  name, channel, group: name, origin: 'builtin', provider: 'host', chars: 5,
  on: true, present: true, blocked: false, overridden: false, suppressible: true,
  step: 30, text: name + ' text', source: name + ' source',
  ...extra,
})
const viewSessionA = {
  scope: 'session', sessionId: 'view-session-a', at: Date.now(), stale: false, truncated: false,
  host: { system: null, tools: null },
  sections: [],
  contexts: [makeCaptureRow('risk-override', 'contexts', { risk: true, overridden: true, on: true, present: true, provider: 'host' })],
  tools: [makeCaptureRow('cond-tool', 'tools', { on: false, present: false, blocked: false, step: 30 })],
  skills: [],
  messages: [makeCaptureRow('time-context', 'messages', { on: true, step: 30, origin: 'preset', provider: 'standard' })],
}
const viewSessionB = { ...viewSessionA, sessionId: 'view-session-b' }
const viewGlobal = {
  scope: 'global', at: Date.now(), stale: false, truncated: false,
  host: { system: null, tools: null },
  sections: [], contexts: [], tools: [], skills: [],
  messages: [makeCaptureRow('time-context', 'messages', { on: true, step: null, origin: 'preset', provider: 'standard', chars: 9 })],
}
const sessionViewEntryCalls = []
const sessionViewApplyPayloads = []
const viewProfile = {
  id: 'view-profile', label: 'View profile', description: '',
  sections: { mode: 'all', names: [], replace: {} },
  contexts: { mode: 'all', names: [], replace: {} },
  skills: { mode: 'all', names: [], replace: {} },
  tools: { mode: 'all', names: [], replace: {} },
  messages: { mode: 'all', names: [], replace: {} },
  prompt: { prefix: '', suffix: '' },
}
const sessionViewState = (capture) => ({
  ok: true,
  value: {
    rev: '1:1',
    capture,
    profiles: [viewProfile],
    sessionPinned: true,
    sessionProfile: 'view-profile',
    resolved: 'view-profile',
    defaultProfile: 'view-profile',
  },
})
rpcHandler = (channel, endpoint, payload) => {
  if (endpoint === 'state') {
    const capture = payload && payload.session === 'view-session-a'
      ? viewSessionA
      : payload && payload.session === 'view-session-b'
        ? viewSessionB
        : viewGlobal
    return Promise.resolve(sessionViewState(capture))
  }
  if (endpoint === 'apply') {
    sessionViewApplyPayloads.push(payload)
    return Promise.resolve(sessionViewState(viewSessionA))
  }
  if (endpoint === 'entry-text') {
    sessionViewEntryCalls.push(payload)
    return Promise.resolve({ ok: true, value: { name: payload.name, channel: payload.channel, text: 'captured text', source: 'captured source', chars: 10 } })
  }
  return Promise.resolve({ ok: true, value: {} })
}
const sessionViewTest = mount(sessionViewComponent, { sessionId: 'view-session-a' })
await settle()
await waitForTree(() => sessionViewTest.tree(), (currentTree) => textOf(currentTree).includes('risk-override'), 'synthetic session view did not load')
const sessionRowsByName = (name) => findAll(sessionViewTest.tree(), (node) => node.props && typeof node.props.className === 'string' && node.props.className.split(' ').includes('cp-row'))
  .filter((row) => findAll(row, (node) => node.props && node.props.className === 'cp-name' && textOf(node) === name).length > 0)
if (sessionRowsByName('time-context').length !== 1) throw new Error('message row duplicated across steps: ' + sessionRowsByName('time-context').length)
const riskRow = sessionRowsByName('risk-override')[0]
if (!riskRow || !textOf(riskRow).includes('entries.badge.risk')) throw new Error('overridden-but-enabled risk context lost its risk badge')
const absentSessionRow = sessionRowsByName('cond-tool')[0]
if (!absentSessionRow || !textOf(absentSessionRow).includes('sessionView.status.absent')) throw new Error('session absent tool row missing')
const sessionTimeRow = sessionRowsByName('time-context')[0]
const sessionTimeToggle = findAll(sessionTimeRow, (node) => node.type === 'button' && node.props.role === 'switch')[0]
if (!sessionTimeToggle || sessionTimeToggle.props.disabled === true || sessionTimeToggle.props['aria-checked'] !== true) {
  throw new Error('session view toggle missing or disabled')
}
sessionTimeToggle.props.onClick()
await settle()
if (!textOf(sessionViewTest.tree()).includes('page.apply.unsaved')) throw new Error('session view toggle did not stage a draft')
const sessionApplyButton = findAll(sessionViewTest.tree(), (node) => node.type === 'button' && textOf(node) === 'page.apply.apply')[0]
if (!sessionApplyButton) throw new Error('session view apply button missing')
sessionApplyButton.props.onClick()
await settle(20)
if (!sessionViewApplyPayloads.length || !sessionViewApplyPayloads[0].profiles[0].messages.names.includes('time-context')) {
  throw new Error('session view apply did not persist the toggle: ' + JSON.stringify(sessionViewApplyPayloads))
}
if (textOf(sessionViewTest.tree()).includes('page.apply.unsaved')) throw new Error('session view draft was not cleared after apply')
findAll(absentSessionRow, (node) => node.type === 'button' && textOf(node) === 'entries.action.view')[0].props.onClick()
await settle()
const absentEntryCall = sessionViewEntryCalls.filter((payload) => payload.name === 'cond-tool').slice(-1)[0]
if (!absentEntryCall || absentEntryCall.session !== 'view-session-a') {
  throw new Error('session-scoped absent row dropped its session id: ' + JSON.stringify(absentEntryCall))
}
const sessionSearch = findAll(sessionViewTest.tree(), (node) => node.type === 'input' && node.props.className === 'cp-input cp-search')[0]
sessionSearch.props.onChange({ target: { value: 'time' } })
await settle()
if (findAll(sessionViewTest.tree(), (node) => node.type === 'input' && node.props.className === 'cp-input cp-search')[0].props.value !== 'time') {
  throw new Error('session view search fixture did not update')
}
sessionViewTest.update({ sessionId: 'view-session-b' })
await settle()
await waitForTree(() => sessionViewTest.tree(), (currentTree) => textOf(currentTree).includes('risk-override'), 'session view did not load the new session')
if (findAll(sessionViewTest.tree(), (node) => node.type === 'input' && node.props.className === 'cp-input cp-search')[0].props.value !== '') {
  throw new Error('session switch did not reset the search filter')
}
if (findAll(sessionViewTest.tree(), (node) => String(node.props && node.props.className || '').includes('cp-drawer')).length > 0) {
  throw new Error('session switch kept the previous drawer open')
}
sessionViewTest.unmount()
console.log('SESSION VIEW ROWS + RESET OK')

// --- client: heaviest group sort, provider grouping, a11y, cyclic tree ------
const synthSections = []
for (let index = 1; index <= 11; index += 1) {
  synthSections.push(makeCaptureRow('builtin-' + index, 'sections', { group: 'g' + index, origin: 'builtin', provider: 'host', chars: 10, step: null }))
}
synthSections.push(makeCaptureRow('heavy-plugin', 'sections', { group: 'heavy', origin: 'plugin', provider: 'plug', chars: 1000, step: null }))
synthSections.push(makeCaptureRow('preset-a', 'sections', { group: 'shared', origin: 'preset', provider: 'preset-a', chars: 20, step: null }))
synthSections.push(makeCaptureRow('preset-b', 'sections', { group: 'shared', origin: 'preset', provider: 'preset-b', chars: 30, step: null }))
const synthCapture = {
  scope: 'global', at: Date.now(), stale: false, truncated: false,
  host: { system: null, tools: null },
  sections: synthSections, contexts: [], tools: [], skills: [], messages: [],
}
const synthProfiles = [makeClientProfile('synth-p1', 'Synth P1'), makeClientProfile('synth-p2', 'Synth P2')]
const synthSnapshot = (rev, profiles = synthProfiles, capture = synthCapture) => ({
  rev, defaultProfile: profiles[0].id, profiles, bindings: [], bindingsRev: 'synth-bindings',
  workspaces: [], stale: false, scanning: false, capture,
})
rpcHandler = (channel, endpoint, payload) => {
  if (endpoint === 'state') return Promise.resolve({ ok: true, value: synthSnapshot('700:700') })
  return call(endpoint, payload || {})
}
page = mount(pageComponent, {})
await settle()
await waitForUi((currentTree) => textOf(currentTree).includes('page.tab.entries'), 'synthetic page did not load')
const builtinRow = findAll(page.tree(), (node) => node.props && node.props.className === 'cp-row' && textOf(node).includes('builtin-1'))[0]
const builtinSwitch = builtinRow ? findAll(builtinRow, (node) => node.type === 'button' && node.props.role === 'switch')[0] : null
if (!builtinSwitch || !String(builtinSwitch.props['aria-label'] || '').includes('builtin-1')) {
  throw new Error('toggle has no entry-specific accessible name: ' + JSON.stringify(builtinSwitch && builtinSwitch.props))
}
let groupHead = findAll(page.tree(), (node) => node.props && node.props.className === 'cp-group-head')[0]
if (!groupHead || groupHead.props.role !== 'button' || groupHead.props.tabIndex !== 0 || groupHead.props['aria-expanded'] !== true) {
  throw new Error('group header is not keyboard focusable: ' + JSON.stringify(groupHead && groupHead.props))
}
groupHead.props.onKeyDown({ key: 'Enter', preventDefault() {} })
await settle()
groupHead = findAll(page.tree(), (node) => node.props && node.props.className === 'cp-group-head')[0]
if (!groupHead || groupHead.props['aria-expanded'] !== false) throw new Error('group header keyboard collapse failed')
groupHead.props.onKeyDown({ key: ' ', preventDefault() {} })
await settle()
const profileTrigger = findAll(page.tree(), (node) => node.type === 'button' && node.props.className === 'cp-btn cp-profile-trigger')[0]
profileTrigger.props.onClick()
await settle()
const treePop = findAll(page.tree(), (node) => node.props && node.props.role === 'tree')[0]
if (!treePop || typeof treePop.props.onKeyDown !== 'function') throw new Error('profile tree lacks keyboard navigation handler')
if (findAll(page.tree(), (node) => node.props && node.props.role === 'treeitem').length !== 2) throw new Error('profile tree rows missing')
findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'page.tab.overview')[0].props.onClick()
await settle()
const heaviestCard = findAll(page.tree(), (node) => node.props && node.props.className === 'cp-card' && textOf(node).includes('overview.heaviest'))[0]
if (!heaviestCard) throw new Error('overview heaviest card missing')
const heaviestLabels = findAll(heaviestCard, (node) => node.props && node.props.className === 'cp-name').map(textOf)
if (heaviestLabels.length === 0 || !heaviestLabels[0].includes('heavy')) {
  throw new Error('overview did not sort heaviest groups first: ' + JSON.stringify(heaviestLabels))
}
if (heaviestLabels.filter((label) => label.includes('shared')).length !== 2) {
  throw new Error('same-group rows from different providers were merged: ' + JSON.stringify(heaviestLabels))
}
page.unmount()

const cyclicSnapshot = synthSnapshot('701:701', [
  makeClientProfile('cyc-a', 'Cycle A', { parentId: 'cyc-b' }),
  makeClientProfile('cyc-b', 'Cycle B', { parentId: 'cyc-a' }),
], synthCapture)
rpcHandler = (channel, endpoint, payload) => {
  if (endpoint === 'state') return Promise.resolve({ ok: true, value: cyclicSnapshot })
  return call(endpoint, payload || {})
}
page = mount(pageComponent, {})
await settle()
await waitForUi((currentTree) => textOf(currentTree).includes('page.tab.entries'), 'cyclic page did not load')
findAll(page.tree(), (node) => node.type === 'button' && node.props.className === 'cp-btn cp-profile-trigger')[0].props.onClick()
await settle()
if (!profileRow('cyc-a') || !profileRow('cyc-b')) throw new Error('cyclic profiles disappeared from the tree')
if (findAll(page.tree(), (node) => node.props && node.props.className === 'cp-profile-row').length !== 2) {
  throw new Error('cyclic profile tree produced duplicate rows')
}
page.unmount()
console.log('CLIENT OVERVIEW + A11Y + CYCLE OK')

// --- client: load failure retry, in-flight dedupe, stale response ignore ----
let loadAttempts = 0
const oldSnapshot = synthSnapshot('800:800', [makeClientProfile('stale-p1', 'Old Label'), makeClientProfile('stale-p2', 'Other')])
const freshSnapshot = synthSnapshot('801:801', [makeClientProfile('stale-p1', 'Fresh Label'), makeClientProfile('stale-p2', 'Other')])
rpcHandler = (channel, endpoint, payload) => {
  if (endpoint === 'state') {
    loadAttempts += 1
    if (loadAttempts === 1) return Promise.resolve({ ok: false, error: { message: 'INITIAL_LOAD_FAILED' } })
    return Promise.resolve({ ok: true, value: oldSnapshot })
  }
  return call(endpoint, payload || {})
}
page = mount(pageComponent, {})
await settle()
await waitForUi((currentTree) => textOf(currentTree).includes('INITIAL_LOAD_FAILED'), 'initial load failure was not shown')
const retryButton = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === 'page.refresh')[0]
if (!retryButton) throw new Error('initial load failure has no retry button')
retryButton.props.onClick()
await waitForUi((currentTree) => textOf(currentTree).includes('page.tab.entries'), 'retry after load failure did not load')
if (textOf(page.tree()).includes('INITIAL_LOAD_FAILED')) throw new Error('load error survived a successful retry')
let releaseOldState = null
let stateRequests = 0
rpcHandler = (channel, endpoint, payload) => {
  if (endpoint === 'state') {
    stateRequests += 1
    return new Promise((resolve) => { releaseOldState = () => resolve({ ok: true, value: oldSnapshot }) })
  }
  if (endpoint === 'rescan') return Promise.resolve({ ok: true, value: freshSnapshot })
  if (endpoint === 'delete-profile') return Promise.resolve({ ok: true, value: freshSnapshot })
  return call(endpoint, payload || {})
}
const clickPageButton = (label) => {
  const button = findAll(page.tree(), (node) => node.type === 'button' && textOf(node) === label)[0]
  if (!button) throw new Error('page button missing: ' + label)
  button.props.onClick()
}
clickPageButton('page.refresh')
await settle()
clickPageButton('page.refresh')
await settle()
if (stateRequests !== 1) throw new Error('concurrent load was not deduplicated: ' + stateRequests)
clickPageButton('page.rescan')
await settle()
await waitForUi((currentTree) => textOf(currentTree).includes('Fresh Label'), 'fresh rescan snapshot was not applied')
if (typeof releaseOldState !== 'function') throw new Error('stale state request was not started')
releaseOldState()
await settle(20)
if (!textOf(page.tree()).includes('Fresh Label') || textOf(page.tree()).includes('Old Label')) {
  throw new Error('stale state response rolled the UI back')
}
console.log('CLIENT STALE STATE + LOAD DEDUPE OK')

// --- client: notice timers are replaced in order and cleaned on unmount -----
const realSetTimeout = globalThis.setTimeout
const realClearTimeout = globalThis.clearTimeout
const noticeTimers = new Map()
let noticeTimerId = 0
globalThis.setTimeout = (fn, delay, ...args) => {
  if (delay === 4000) {
    const id = 'notice-timer-' + (noticeTimerId += 1)
    noticeTimers.set(id, fn)
    return id
  }
  return realSetTimeout(fn, delay, ...args)
}
globalThis.clearTimeout = (id) => {
  if (typeof id === 'string' && id.startsWith('notice-timer-')) {
    noticeTimers.delete(id)
    return
  }
  return realClearTimeout(id)
}
try {
  clickPageButton('entries.delete')
  await settle(20)
  const firstNoticeTimers = [...noticeTimers.keys()]
  if (firstNoticeTimers.length !== 1) throw new Error('notice timer was not tracked')
  clickPageButton('entries.delete')
  await settle(20)
  if (noticeTimers.size !== 1 || noticeTimers.has(firstNoticeTimers[0])) {
    throw new Error('a later notice did not replace the earlier timer')
  }
  page.unmount()
  if (noticeTimers.size !== 0) throw new Error('notice timer survived unmount')
} finally {
  globalThis.setTimeout = realSetTimeout
  globalThis.clearTimeout = realClearTimeout
  rpcHandler = (channel, endpoint, payload) => call(endpoint, payload || {})
}
console.log('CLIENT NOTICE TIMER OK')

// --- client: chip menu keyboard handler and disabled state while switching --
const chipA11yRequests = []
let releaseChipChoice = null
const chipA11ySnapshot = {
  rev: '1:1',
  profiles: [{ id: 'p1', label: 'Chip P1' }, { id: 'p2', label: 'Chip P2' }],
  resolved: 'p1', sessionPinned: true, sessionMode: 'manual', sessionProfile: 'p1', defaultProfile: 'p1',
}
rpcHandler = (channel, endpoint, payload) => {
  if (endpoint === 'state') return Promise.resolve({ ok: true, value: chipA11ySnapshot })
  if (endpoint === 'set-session') {
    chipA11yRequests.push(payload)
    return new Promise((resolve) => {
      releaseChipChoice = () => resolve({ ok: true, value: { ...chipA11ySnapshot, resolved: payload.profile, sessionProfile: payload.profile } })
    })
  }
  return Promise.resolve({ ok: true, value: {} })
}
const a11yChip = mount(chipComponent, { sessionId: 'chip-a11y' })
await settle()
await waitForTree(() => a11yChip.tree(), (currentTree) => findAll(currentTree, (node) => node.type === 'button' && node.props['aria-haspopup'] === 'menu').length > 0, 'a11y chip did not load')
findAll(a11yChip.tree(), (node) => node.type === 'button' && node.props['aria-haspopup'] === 'menu')[0].props.onClick()
await settle()
const a11yMenu = findAll(a11yChip.tree(), (node) => node.props && node.props.role === 'menu')[0]
if (!a11yMenu || typeof a11yMenu.props.onKeyDown !== 'function') throw new Error('chip menu lacks keyboard navigation handler')
const chipChoiceP2 = () => findAll(a11yChip.tree(), (node) => node.props && node.props.role === 'menuitemradio' && textOf(node).includes('Chip P2'))[0]
if (!chipChoiceP2() || chipChoiceP2().props.disabled !== false) throw new Error('chip choice unexpectedly disabled before write')
chipChoiceP2().props.onClick()
await settle()
if (chipA11yRequests.length !== 1) throw new Error('chip write was not started')
const busyChoices = findAll(a11yChip.tree(), (node) => node.props && node.props.role === 'menuitemradio')
if (busyChoices.length === 0 || !busyChoices.every((node) => node.props.disabled === true && node.props['aria-disabled'] === true)) {
  throw new Error('busy chip choices stayed enabled/focusable')
}
chipChoiceP2().props.onClick()
await settle()
if (chipA11yRequests.length !== 1) throw new Error('disabled chip choice still issued a write')
releaseChipChoice()
await waitForTree(() => a11yChip.tree(), (currentTree) => !findAll(currentTree, (node) => node.props && node.props.role === 'menu').length, 'chip menu did not close after success')
a11yChip.unmount()
rpcHandler = (channel, endpoint, payload) => call(endpoint, payload || {})
console.log('CLIENT CHIP MENU KEYBOARD + DISABLED OK')
console.log('RENDER INTERACTION OK', JSON.stringify({ slots: registrations.map((entry) => entry.name) }))

// --- a cached pin must not outlive a deleted profile/session entry ------------
const pinLossProfile = { ...profile, id: 'pin-loss', label: 'Pin loss', messages: { mode: 'all', names: [], replace: {} } }
if (!(await call('save-profile', { profile: pinLossProfile })).ok) throw new Error('pin loss profile save failed')
const pinLossPin = await call('set-session', { session: 'session-test', profile: 'pin-loss' })
if (!pinLossPin.ok) throw new Error('pin loss pin failed')
const pinLossPre = (handlers.get('agent:agent/pre-step') || [])[0]
const pinLossMessages = [{ id: 'pin-loss-u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] }]
await rawWaterfall(assembly, { ...context, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => assembly)
await pinLossPre({ step: 60, messages: pinLossMessages, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: pinLossMessages }))
emitStepStart(session)
const pinLossDeleted = await call('delete-profile', { id: 'pin-loss' })
if (!pinLossDeleted.ok) throw new Error('pin loss delete failed: ' + JSON.stringify(pinLossDeleted.error))
const pinLossAfterDelete = (await call('state', { session: 'session-test' })).value
if (pinLossAfterDelete.sessionPinned !== false) throw new Error('deleted profile left the session pinned')
await rawWaterfall(assembly, { ...context, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => assembly)
const repinned = await pinLossPre({ step: 61, messages: pinLossMessages, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: pinLossMessages }))
if (!repinned || repinned.kind === 'reject') throw new Error('pin-loss pre-step broke')
const pinLossAfterSend = (await call('state', { session: 'session-test' })).value
if (pinLossAfterSend.sessionPinned !== true) {
  throw new Error('session stayed unpinned after sending a message following profile deletion: ' + JSON.stringify(pinLossAfterSend))
}
console.log('STALE PIN FLAG OK')

// --- delayed materialization must not overwrite a newer admitted capture ------
const materializeSession = {
  id: 'session-materialize-race',
  header: { id: 'session-materialize-race', cwd: 'C:/tmp' },
  surface: { nodes: [] },
  eventAt: () => undefined,
  requestHeader: () => null,
}
const materializeAgent = {
  session: materializeSession,
  model: { current: () => ({ provider: 'cpa', model: 'mat-a' }) },
  ctx: {
    on(event, fn) { const list = handlers.get('agent:' + event) || []; list.push(fn); handlers.set('agent:' + event, list); return () => {} },
    effect(fn) { fn(); return () => {} },
    inject() { return { dispose: async () => {} } },
  },
}
agents.set(materializeSession.id, materializeAgent)
for (const fn of handlers.get('agent/created') || []) await fn({ agent: materializeAgent, source: 'startup' })
// Refresh the global inventory first so state's ensure() will not rescan and
// consume the gated skills.list() call.
await call('rescan', {})
materializeAgent.model = { current: () => ({ provider: 'cpa', model: 'mat-a' }) }
const matContextA = { agent: materializeAgent, scope: materializeAgent, modelSelection: { provider: 'cpa', model: 'mat-a' } }
await rawWaterfall(assembly, matContextA, async () => assembly)
emitStepStart(materializeSession)
let releaseSkillList = null
skillListGateHit = false
skillListGate = new Promise((resolve) => { releaseSkillList = resolve })
const firstMaterialize = call('state', { session: materializeSession.id })
for (let attempt = 0; attempt < 100 && !skillListGateHit; attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 0))
}
if (!skillListGateHit) throw new Error('delayed materialization did not reach skills.list() gate')
materializeAgent.model = { current: () => ({ provider: 'cpa', model: 'mat-b' }) }
const matContextB = { agent: materializeAgent, scope: materializeAgent, modelSelection: { provider: 'cpa', model: 'mat-b' } }
await rawWaterfall(assembly, matContextB, async () => assembly)
emitStepStart(materializeSession)
const secondMaterialize = await call('state', { session: materializeSession.id })
if (!secondMaterialize.ok || !secondMaterialize.value.capture || secondMaterialize.value.capture.model !== 'mat-b') {
  throw new Error('newer materialization did not publish capture B: ' + JSON.stringify(secondMaterialize.value && secondMaterialize.value.capture && secondMaterialize.value.capture.model))
}
const releaseSkills = releaseSkillList
skillListGate = null
releaseSkills()
const firstResult = await firstMaterialize
if (!firstResult.ok || !firstResult.value.capture || firstResult.value.capture.model !== 'mat-b') {
  throw new Error('delayed materialization overwrote the newer capture: ' + JSON.stringify(firstResult.value && firstResult.value.capture && firstResult.value.capture.model))
}
const afterMaterializeRace = await call('state', { session: materializeSession.id })
if (!afterMaterializeRace.value.capture || afterMaterializeRace.value.capture.model !== 'mat-b') {
  throw new Error('stale capture remained after delayed materialization: ' + JSON.stringify(afterMaterializeRace.value.capture && afterMaterializeRace.value.capture.model))
}
const materializeUnchanged = await call('state', { session: materializeSession.id, knownRev: afterMaterializeRace.value.rev })
if (materializeUnchanged.value.unchanged !== true) throw new Error('materialization race left a mismatched revision')
console.log('MATERIALIZE RACE OK')

// --- branch independence: parent edits never overwrite the branch profile ---
const inheritanceState = await call('state', {})
const rootBefore = inheritanceState.value.profiles.find((entry) => entry.id === 'profile-1')
const branchBefore = inheritanceState.value.profiles.find((entry) => entry.id === 'profile-1-1')
if (!rootBefore || !branchBefore) throw new Error('branch fixtures missing')
if (!rootBefore.sections.names.includes('tool:read')) throw new Error('parent fixture no longer disables tool:read')
const branchEdit = {
  ...branchBefore,
  label: 'branch own',
  sections: { mode: 'all', names: [], replace: { 'harness:identity': 'branch override', 'tool:read': 'branch read' } },
  skills: { mode: 'all', names: [], replace: {} },
}
const branchSaved = await call('save-profile', { profile: branchEdit })
if (!branchSaved.ok) throw new Error('branch own save failed: ' + JSON.stringify(branchSaved.error))
const afterBranchEdit = await call('state', {})
const branchOwned = afterBranchEdit.value.profiles.find((entry) => entry.id === 'profile-1-1')
if (!branchOwned) throw new Error('branch profile lost')
if (branchOwned.sections.names.includes('tool:read')) throw new Error('branch could not enable a parent-disabled section')
if (branchOwned.sections.replace['tool:read'] !== 'branch read') throw new Error('branch replacement on a parent-disabled section was lost')
if (branchOwned.sections.replace['harness:identity'] !== 'branch override') throw new Error('branch could not override a parent-modified section: ' + branchOwned.sections.replace['harness:identity'])
if (branchOwned.skills.names.includes('office')) throw new Error('branch could not enable a parent-disabled skill')
const rootEdit = {
  ...rootBefore,
  sections: { mode: 'except', names: ['tool:read', 'harness:source'], replace: { 'harness:identity': 'Parent v2' } },
}
await call('save-profile', { profile: rootEdit })
const afterParentEdit = await call('state', {})
const branchSynced = afterParentEdit.value.profiles.find((entry) => entry.id === 'profile-1-1')
if (!branchSynced) throw new Error('branch profile lost after parent edit')
if (branchSynced.sections.names.includes('harness:source')) throw new Error('branch was overwritten by the parent edit')
if (branchSynced.sections.names.includes('tool:read')) throw new Error('branch-owned section was not preserved')
if (branchSynced.sections.replace['harness:identity'] !== 'branch override') throw new Error('parent replacement overwrote the branch')
if (branchSynced.sections.replace['tool:read'] !== 'branch read') throw new Error('branch-owned replacement was not preserved')
const rootEnabled = {
  ...rootBefore,
  sections: { mode: 'all', names: [], replace: { 'harness:identity': 'Parent v3' } },
}
await call('save-profile', { profile: rootEnabled })
const afterParentEnable = await call('state', {})
const branchDropped = afterParentEnable.value.profiles.find((entry) => entry.id === 'profile-1-1')
if (!branchDropped) throw new Error('branch profile lost after parent enable')
if (branchDropped.sections.names.includes('tool:read')) throw new Error('branch left a now-parent-enabled section disabled')
if (branchDropped.sections.replace['tool:read'] !== 'branch read') throw new Error('branch replacement was lost after parent edit')
if (branchDropped.own !== undefined) throw new Error('branch kept stale ownership metadata')
if (branchDropped.sections.replace['harness:identity'] !== 'branch override') throw new Error('latest parent replacement overwrote the branch')
console.log('BRANCH INDEPENDENCE OK', JSON.stringify({ sections: branchDropped.sections, skills: branchDropped.skills }))

// Parent changes never touch the branch; both sides stay stored independently.
const rootDisabledAgain = {
  ...rootBefore,
  sections: { mode: 'except', names: ['tool:read'], replace: { 'harness:identity': 'Parent v4' } },
}
await call('save-profile', { profile: rootDisabledAgain })
const afterSecondDisable = await call('state', {})
const branchSecond = afterSecondDisable.value.profiles.find((entry) => entry.id === 'profile-1-1')
if (!branchSecond) throw new Error('branch lost after second parent disable')
if (branchSecond.sections.replace['tool:read'] !== 'branch read') throw new Error('branch replacement was lost')
if (branchSecond.own !== undefined) throw new Error('branch ownership metadata emerged')
const persistedBranch = JSON.parse(readFileSync(testHome + '/storages/context-presets/state.json', 'utf8')).profiles['profile-1-1']
if (persistedBranch.sections.replace['tool:read'] !== 'branch read' || persistedBranch.own !== undefined) {
  throw new Error('branch state was not stored independently on disk')
}
const branchReload = makeHostCtx()
apply(branchReload.ctx)
const reloadedBranchState = await branchReload.call('state', {})
const reloadedBranch = reloadedBranchState.value.profiles.find((entry) => entry.id === 'profile-1-1')
if (!reloadedBranch || reloadedBranch.sections.replace['tool:read'] !== 'branch read' || reloadedBranch.own !== undefined) {
  throw new Error('branch state changed across a reload')
}
console.log('BRANCH PERSIST OK')

// --- a branch created together with its parent draft inherits that draft --------
const draftParent = {
  ...rootBefore,
  label: 'parent with draft',
  sections: { mode: 'except', names: ['tool:read', 'harness:source'], replace: { 'harness:identity': 'Parent draft' } },
}
const draftBranch = {
  ...branchBefore,
  id: 'profile-1-9',
  label: 'draft branch',
  sections: { mode: 'all', names: [], replace: {} },
  own: { sections: [], contexts: [], skills: [], tools: [] },
}
const draftBatch = await call('apply', { profiles: [draftParent, draftBranch] })
if (!draftBatch.ok) throw new Error('parent draft + branch batch failed: ' + JSON.stringify(draftBatch.error))
const draftBranchState = draftBatch.value.profiles.find((entry) => entry.id === 'profile-1-9')
const draftParentState = draftBatch.value.profiles.find((entry) => entry.id === 'profile-1')
if (!draftParentState.sections.names.includes('harness:source')) throw new Error('parent draft was not applied with the branch')
if (draftBranchState.sections.names.includes('harness:source')) throw new Error('new branch followed the parent draft unexpectedly: ' + JSON.stringify(draftBranchState.sections))
if (draftBranchState.own !== undefined) throw new Error('new branch kept ownership metadata')
await call('delete-profile', { id: 'profile-1-9' })
console.log('BRANCH WITH DRAFT OK')

// --- deleting a profile deletes its branches; the rest of the state survives ---
const deleteRoot = { ...profile, id: 'del-root', label: 'Delete root' }
const deleteOwn = { sections: [], contexts: [], skills: [], tools: [] }
await call('save-profile', { profile: deleteRoot })
await call('save-profile', { profile: { ...deleteRoot, id: 'del-root-1', label: 'Delete child', own: deleteOwn } })
await call('save-profile', { profile: { ...deleteRoot, id: 'del-root-1-1', label: 'Delete grandchild', own: deleteOwn } })
await call('save-profile', { profile: { ...deleteRoot, id: 'del-root-2', label: 'Delete sibling', own: deleteOwn } })
await call('save-profile', { profile: { ...deleteRoot, id: 'keep-root', label: 'Keep root' } })
await call('apply', {
  format: 'unified',
  bindingsBaseRev: await bindingsRevFrom(call),
  bindings: [
    { id: 'del-b1', workspace: '/tmp/del-root-1', model: '', profile: 'del-root-1' },
    { id: 'del-b2', workspace: '', model: 'del-model', profile: 'del-root-1-1' },
    { id: 'del-b3', workspace: '', model: 'keep-model', profile: 'keep-root' },
  ],
})
await call('set-session', { session: 'del-session', profile: 'del-root-1-1' })
const deletedTree = await call('delete-profile', { id: 'del-root' })
if (!deletedTree.ok) throw new Error('delete subtree failed: ' + JSON.stringify(deletedTree.error))
const deletedIds = deletedTree.value.profiles.map((entry) => entry.id)
for (const gone of ['del-root', 'del-root-1', 'del-root-1-1', 'del-root-2']) {
  if (deletedIds.includes(gone)) throw new Error('deleted subtree member survived: ' + gone)
}
if (!deletedIds.includes('keep-root')) throw new Error('deleting a subtree removed an unrelated root')
const deletedState = await call('state', {})
if (deletedState.value.bindings.some((row) => row.profile.startsWith('del-root'))) throw new Error('binding still targets a deleted subtree member')
const keptBinding = deletedState.value.bindings.find((row) => row.id === 'del-b3')
if (!keptBinding || keptBinding.profile !== 'keep-root') throw new Error('unrelated binding was dropped')
const deletedDoc = JSON.parse(readFileSync(testHome + '/storages/context-presets/state.json', 'utf8'))
if (deletedDoc.sessions['del-session']) throw new Error('session still points at a deleted subtree member')
console.log('PROFILE DELETE SUBTREE OK', JSON.stringify({ profiles: deletedIds, bindings: deletedState.value.bindings.map((row) => row.profile) }))

// --- two instances sharing one state.json do not clobber each other ---------------
function makeHostCtx() {
  let hostRpc = null
  const disposers = []
  const trackEffect = (fn) => {
    const dispose = fn()
    const wrapped = typeof dispose === 'function' ? dispose : () => {}
    disposers.push(wrapped)
    return wrapped
  }
  const hostCtx = {
    on() { return () => {} },
    get(name) { if (name === 'skills') return { list: async () => [] }; return undefined },
    systemPrompt: { layers: { merge: () => new Map() }, assemble: async () => ({ sections: [], contexts: [], variables: {} }) },
    effect(fn) { return trackEffect(fn) },
    inject(deps, callback) {
      callback({
        tools: { getAll: () => [], restrict: () => () => {} },
        skills: { register: () => () => {} },
        connection: {
          rpc: {
            handle(channel, handler) {
              if (!deps.includes('webServer')) throw new Error('connection: RPC channels require a WebServer')
              hostRpc = { channel, handler }
              return () => Promise.resolve()
            },
          },
        },
        effect(fn) { return trackEffect(fn) },
      })
    },
    tools: { getAll: () => [], restrict: () => () => {} },
  }
  const callOn = async (method, payload) => {
    if (hostRpc === null) throw new Error('host RPC channel not registered')
    return hostRpc.handler(method, payload, new AbortController().signal, { principal: { kind: 'owner' } })
  }
  return {
    ctx: hostCtx,
    call: callOn,
    async dispose() {
      for (const dispose of disposers.splice(0).reverse()) {
        try { await dispose() } catch (error) { /* test cleanup */ }
      }
    },
  }
}
const stateFile = testHome + '/storages/context-presets/state.json'
const mergedBefore = JSON.parse(readFileSync(stateFile, 'utf8'))
if (!mergedBefore.profiles['no-sdk']) throw new Error('first instance lost its own profile')
const second = makeHostCtx()
apply(second.ctx)
const secondState = await second.call('state', {})
if (!secondState.ok) throw new Error('second instance state failed')
if (!secondState.value.profiles.some((profile) => profile.id === 'no-sdk')) throw new Error('second instance did not read the first instance state')
const secondProfile = { ...secondState.value.profiles[0], id: 'second-only', label: 'Second only' }
const secondSaved = await second.call('save-profile', { profile: secondProfile })
if (!secondSaved.ok) throw new Error('second instance save failed: ' + JSON.stringify(secondSaved.error))
const mergedAfter = JSON.parse(readFileSync(stateFile, 'utf8'))
if (!mergedAfter.profiles['no-sdk'] || !mergedAfter.profiles['second-only']) throw new Error('second instance clobbered state.json')
// The first instance must also refresh before its next write.
const firstAgain = await call('save-profile', { profile: { ...secondProfile, id: 'first-only', label: 'First only' } })
if (!firstAgain.ok) throw new Error('first instance save failed')
const mergedFinal = JSON.parse(readFileSync(stateFile, 'utf8'))
if (!mergedFinal.profiles['second-only'] || !mergedFinal.profiles['first-only']) throw new Error('first instance clobbered the second instance state')
console.log('MULTI INSTANCE OK', JSON.stringify(Object.keys(mergedFinal.profiles).sort()))

// --- failed writes roll back memory/disk and lock failures refuse the write ---
const previousDshHome = process.env.DSH_HOME
const robustHome = testHome + '/robust-home'
process.env.DSH_HOME = robustHome
try {
  rmSync(robustHome, { recursive: true, force: true })
  mkdirSync(robustHome + '/storages/context-presets', { recursive: true })
  const robustHost = makeHostCtx()
  apply(robustHost.ctx)
  const robustDir = robustHome + '/storages/context-presets'
  const robustFile = robustDir + '/state.json'
  const seedSave = await robustHost.call('save-profile', { profile: { ...profile, id: 'seed', label: 'Seed' } })
  if (!seedSave.ok) throw new Error('robust seed save failed: ' + JSON.stringify(seedSave.error))
  const chipPayload = { session: 'session-write-failure', view: 'chip', selection: { model: 'before' } }
  for (const profile of ['seed', 'auto']) {
    if (!(await robustHost.call('set-session', { ...chipPayload, profile })).ok) throw new Error('chip lock fixture failed')
  }
  const ghost = { ...profile, id: 'ghost', label: 'Ghost' }
  const realNow = Date.now
  const fixedNow = 1700000000000
  const tempBlocker = robustFile + '.tmp-' + process.pid + '-' + fixedNow
  mkdirSync(tempBlocker)
  Date.now = () => fixedNow
  const persistWarnings = []
  const originalPersistWarn = console.warn
  console.warn = (...args) => { persistWarnings.push(args.map((part) => String(part)).join(' ')) }
  let failedWrite
  try {
    failedWrite = await robustHost.call('save-profile', { profile: ghost })
    const failedChip = await robustHost.call('set-session', { ...chipPayload, profile: 'seed' })
    if (failedChip.ok || failedChip.error.code !== 'context-presets/write-io') throw new Error('chip persist error code lost')
  } finally {
    Date.now = realNow
    console.warn = originalPersistWarn
  }
  if (failedWrite.ok !== false) throw new Error('failed persist was reported as success: ' + JSON.stringify(failedWrite))
  if (persistWarnings.filter((line) => line.includes('state persist failed')).length !== 2
    || !persistWarnings.some((line) => line.includes('endpoint=set-session') && line.includes('session=session-write-failure')
      && line.includes('code=context-presets/write-io'))) throw new Error('missing or duplicate chip write warning: ' + JSON.stringify(persistWarnings))
  if (!persistWarnings.some((line) => line.includes('[context-presets]') && line.includes('state persist failed')
    && line.includes('path=' + robustFile) && line.includes('code=') && line.includes('message='))) {
    throw new Error('state persist failure log lacks path or error context: ' + JSON.stringify(persistWarnings))
  }
  const afterFailedWrite = await robustHost.call('state', {})
  if (afterFailedWrite.value.profiles.some((entry) => entry.id === 'ghost')) throw new Error('failed persist leaked into memory')
  if (JSON.parse(readFileSync(robustFile, 'utf8')).profiles.ghost) throw new Error('failed persist leaked to disk')
  rmSync(tempBlocker, { recursive: true, force: true })
  const retrySave = await robustHost.call('save-profile', { profile: ghost })
  if (!retrySave.ok) throw new Error('retry after failed persist was rejected: ' + JSON.stringify(retrySave.error))

  const lockFile = robustFile + '.lock'
  writeFileSync(lockFile, 'valid-other-owner')
  const lockedSave = await robustHost.call('save-profile', { profile: { ...profile, id: 'locked-out', label: 'Locked out' } })
  if (lockedSave.ok !== false || lockedSave.error.code !== 'context-presets/lock-busy' || !/state lock is busy/.test(lockedSave.error.message)) {
    throw new Error('valid lock did not refuse the write: ' + JSON.stringify(lockedSave))
  }
  if (readFileSync(lockFile, 'utf8') !== 'valid-other-owner') throw new Error('busy lock release deleted another writer lock')
  const afterLocked = await robustHost.call('state', {})
  if (afterLocked.value.profiles.some((entry) => entry.id === 'locked-out')) throw new Error('locked write leaked into memory')
  // Even an old lock is never stolen automatically: a slow live writer can
  // exceed any age threshold, so stale recovery stays manual/fail-closed.
  const oldTime = new Date(Date.now() - 60000)
  utimesSync(lockFile, oldTime, oldTime)
  const staleLockedSave = await robustHost.call('save-profile', { profile: { ...profile, id: 'stale-locked', label: 'Stale locked' } })
  if (staleLockedSave.ok !== false || !/state lock is busy/.test(staleLockedSave.error.message)) {
    throw new Error('old lock was stolen automatically: ' + JSON.stringify(staleLockedSave))
  }
  if (readFileSync(lockFile, 'utf8') !== 'valid-other-owner') throw new Error('old lock was removed automatically')
  writeFileSync(lockFile, '999999999:0:dead-owner')
  const reclaimed = await robustHost.call('save-profile', { profile: { ...profile, id: 'dead-lock-reclaimed', label: 'Reclaimed' } })
  if (!reclaimed.ok) throw new Error('dead owner lock was not reclaimed: ' + JSON.stringify(reclaimed))
  if (existsSync(lockFile)) throw new Error('reclaimed lock file was left behind')
  rmSync(lockFile, { force: true })

  const lockWarnings = []
  chmodSync(robustDir, 0o500)
  console.warn = (line) => lockWarnings.push(line)
  try {
    const deniedSave = await robustHost.call('save-profile', { profile: { ...profile, id: 'denied-write', label: 'Denied' } })
    if (deniedSave.ok !== false || !/state lock/.test(deniedSave.error.message)) {
      throw new Error('lock permission failure did not refuse the write: ' + JSON.stringify(deniedSave))
    }
    const deniedSync = await robustHost.call('sync-selection', { ...chipPayload, selection: { model: 'PRIVATE_SYNC_SELECTION' } })
    if (deniedSync.ok || deniedSync.error.code !== 'context-presets/lock-permission') throw new Error('sync lock error code lost')
  } finally {
    console.warn = originalPersistWarn
    chmodSync(robustDir, 0o700)
  }
  if (lockWarnings.filter((line) => line.includes('endpoint=sync-selection') && line.includes('session=session-write-failure')
    && line.includes('code=context-presets/lock-permission')).length !== 1 || lockWarnings.some((line) => line.includes('PRIVATE_SYNC_SELECTION'))) {
    throw new Error('sync lock diagnostics missing or unsafe: ' + JSON.stringify(lockWarnings))
  }
  const savedSession = JSON.parse(readFileSync(robustFile, 'utf8')).sessions[chipPayload.session]
  if (savedSession.mode !== 'auto' || savedSession.model !== 'before') throw new Error('failed chip writes changed the stored session')
  const afterDenied = await robustHost.call('state', {})
  if (afterDenied.value.profiles.some((entry) => entry.id === 'denied-write')) throw new Error('permission-denied write leaked into memory')
  console.log('WRITE ROLLBACK + LOCK OK')
} finally {
  process.env.DSH_HOME = previousDshHome
}

// --- a v3 document merges workspace and model bindings into one table ---------
writeFileSync(stateFile, JSON.stringify({
  version: 3,
  defaultProfile: 'default',
  profiles: { default: { id: 'default', label: 'Default' } },
  bindings: [{ id: 'm1', model: 'deepseek-flash', profile: 'default' }],
  workspaceBindings: [{ id: 'w1', path: 'C:/tmp/', profile: 'default' }],
  sessions: {
    'session-old': {
      profile: 'default', mode: 'auto', at: Date.now(),
      snapshot: { id: 'default', label: 'Default', sections: { mode: 'all', names: [], replace: {} } },
    },
  },
}))
const migratedHost = makeHostCtx()
apply(migratedHost.ctx)
const migratedState = await migratedHost.call('state', {})
if (!migratedState.ok) throw new Error('v3 migration state failed')
const migratedDoc = await waitForValue(
  () => { try { return JSON.parse(readFileSync(stateFile, 'utf8')) } catch { return null } },
  (doc) => doc && doc.version === 6 && doc.profiles && doc.profiles.default && doc.profiles.default.messages
    && Array.isArray(doc.bindings) && doc.bindings.length === 2 && doc.workspaceBindings === undefined,
  'v3 state was not migrated to disk',
)
if (migratedDoc.version !== 6) throw new Error('v3 state was not migrated: ' + migratedDoc.version)
if (!migratedDoc.profiles.default.messages) throw new Error('v5->v6 migration did not add the messages channel')
if (migratedDoc.sessions['session-old'] && migratedDoc.sessions['session-old'].snapshot) throw new Error('v1 snapshot survived migration')
if (migratedDoc.workspaceBindings !== undefined) throw new Error('workspaceBindings survived migration')
if (!Array.isArray(migratedDoc.bindings) || migratedDoc.bindings.length !== 2) throw new Error('bindings were not merged: ' + JSON.stringify(migratedDoc.bindings))
if (migratedDoc.bindings[0].workspace !== 'C:/tmp' || migratedDoc.bindings[0].model !== '') throw new Error('workspace binding was not migrated first: ' + JSON.stringify(migratedDoc.bindings[0]))
if (migratedDoc.bindings[1].model !== 'deepseek-flash' || migratedDoc.bindings[1].workspace !== '') throw new Error('model binding lost: ' + JSON.stringify(migratedDoc.bindings[1]))
console.log('STATE MIGRATION OK', JSON.stringify({ version: migratedDoc.version, bindings: migratedDoc.bindings }))

// --- a v3 root whose id looks like a branch keeps its own config ----------------
writeFileSync(stateFile, JSON.stringify({
  version: 3,
  defaultProfile: 'codex',
  profiles: {
    codex: { id: 'codex', label: 'Codex' },
    'codex-2': {
      id: 'codex-2', label: 'Codex copy',
      sections: { mode: 'all', names: [], replace: { 'harness:identity': 'copy text' } },
      contexts: { mode: 'all', names: [], replace: {} },
      skills: { mode: 'all', names: [], replace: {} },
      tools: { mode: 'all', names: [], replace: {} },
    },
  },
  bindings: [{ id: 'copy-b', model: 'copy-model', profile: 'codex-2' }],
  sessions: { 'session-copy': { profile: 'codex-2', mode: 'auto', at: Date.now() } },
}))
const legacyRootHost = makeHostCtx()
apply(legacyRootHost.ctx)
const legacyRootState = await legacyRootHost.call('state', {})
const legacyCopy = legacyRootState.value.profiles.find((entry) => entry.id === 'codex-2')
if (!legacyCopy) throw new Error('legacy root profile was lost')
if (legacyCopy.parentId !== null) throw new Error('legacy root was re-parented by its id: ' + legacyCopy.parentId)
if (legacyCopy.sections.replace['harness:identity'] !== 'copy text') throw new Error('legacy root config was truncated: ' + JSON.stringify(legacyCopy.sections))
const legacyRootDoc = await waitForValue(
  () => { try { return JSON.parse(readFileSync(stateFile, 'utf8')) } catch { return null } },
  (doc) => doc && doc.version === 6 && doc.profiles && doc.profiles['codex-2']
    && doc.profiles['codex-2'].parentId === null
    && doc.profiles['codex-2'].sections && doc.profiles['codex-2'].sections.replace
    && doc.profiles['codex-2'].sections.replace['harness:identity'] === 'copy text',
  'legacy root state was not migrated to disk',
)
if (legacyRootDoc.version !== 6) throw new Error('legacy root state was not migrated')
if (legacyRootDoc.profiles['codex-2'].parentId !== null) throw new Error('migrated legacy root lost its explicit root edge')
if (legacyRootDoc.profiles['codex-2'].sections.replace['harness:identity'] !== 'copy text') throw new Error('migrated legacy root config was rewritten')
console.log('LEGACY ROOT ID OK', JSON.stringify({ parentId: legacyCopy.parentId }))

// --- v4 branch ids still get their explicit parent edge --------------------------
writeFileSync(stateFile, JSON.stringify({
  version: 4,
  defaultProfile: 'p',
  profiles: {
    p: {
      id: 'p', label: 'Parent',
      sections: { mode: 'except', names: ['X'], replace: { Y: 'parent text' } },
      contexts: { mode: 'all', names: [], replace: {} },
      skills: { mode: 'all', names: [], replace: {} },
      tools: { mode: 'all', names: [], replace: {} },
    },
    'p-1': {
      id: 'p-1', label: 'Branch',
      sections: { mode: 'all', names: [], replace: { Y: 'branch text' } },
      contexts: { mode: 'all', names: [], replace: {} },
      skills: { mode: 'all', names: [], replace: {} },
      tools: { mode: 'all', names: [], replace: {} },
    },
  },
  bindings: [], sessions: {},
}))
const v4Host = makeHostCtx()
apply(v4Host.ctx)
const v4State = await v4Host.call('state', {})
const v4Branch = v4State.value.profiles.find((entry) => entry.id === 'p-1')
if (!v4Branch || v4Branch.parentId !== 'p') throw new Error('v4 branch was not migrated to parentId: ' + JSON.stringify(v4Branch && v4Branch.parentId))
if (v4Branch.own !== undefined) throw new Error('v4 branch kept ownership metadata: ' + JSON.stringify(v4Branch.own))
if (v4Branch.sections.replace.Y !== 'branch text') throw new Error('v4 branch config was rewritten: ' + JSON.stringify(v4Branch.sections))
// A 0.3-style save (no own marker) must stay a root even though "p-2" looks
// like a child of "p".
const legacySave = { ...profile, id: 'p-2', label: 'Legacy save' }
const legacySaved = await v4Host.call('save-profile', { profile: legacySave })
if (!legacySaved.ok) throw new Error('legacy-style save failed: ' + JSON.stringify(legacySaved.error))
const legacySavedProfile = legacySaved.value.profiles.find((entry) => entry.id === 'p-2')
if (!legacySavedProfile || legacySavedProfile.parentId !== null) throw new Error('legacy-style root was attached to a branch: ' + JSON.stringify(legacySavedProfile && legacySavedProfile.parentId))
const legacySavedDoc = await waitForValue(
  () => { try { return JSON.parse(readFileSync(stateFile, 'utf8')) } catch { return null } },
  (doc) => doc && doc.version === 6 && doc.profiles && doc.profiles['p-2'] && doc.profiles['p-2'].parentId === null,
  'legacy-style root edge was not persisted',
)
if (legacySavedDoc.profiles['p-2'].parentId !== null) throw new Error('legacy-style root edge was not persisted')
console.log('V4 BRANCH MIGRATION OK', JSON.stringify({ parentId: v4Branch.parentId }))

// --- a newer state format is never overwritten -----------------------------------
writeFileSync(stateFile, JSON.stringify({ version: 7, defaultProfile: 'future', profiles: { future: { id: 'future', label: 'Future' } }, bindings: [], sessions: {} }))
const third = makeHostCtx()
apply(third.ctx)
const thirdState = await third.call('state', {})
if (!thirdState.ok || thirdState.value.profiles.length !== 1 || thirdState.value.profiles[0].id !== 'default') throw new Error('newer state document was loaded')
const refused = await third.call('save-profile', { profile: { id: 'nope', label: 'Nope', sections: { mode: 'all' }, contexts: { mode: 'all' }, skills: { mode: 'all' }, tools: { mode: 'all' } } })
if (refused.ok !== false) throw new Error('newer state document was overwritten')
if (JSON.parse(readFileSync(stateFile, 'utf8')).version !== 7) throw new Error('newer state document was replaced')
console.log('STATE VERSION GUARD OK')

// --- a state file under the old $DSH_HOME/context-presets path is migrated --------
rmSync(stateFile, { force: true })
rmSync(testHome + '/context-presets', { recursive: true, force: true })
mkdirSync(testHome + '/context-presets', { recursive: true })
writeFileSync(testHome + '/context-presets/state.json', JSON.stringify({
  version: 5,
  defaultProfile: 'legacy',
  profiles: { legacy: { id: 'legacy', label: 'Legacy' } },
  bindings: [{ id: 'legacy-b', workspace: 'C:/tmp', model: '', profile: 'legacy' }],
  sessions: {},
}))
const legacyHost = makeHostCtx()
apply(legacyHost.ctx)
const legacyState = await legacyHost.call('state', {})
if (!legacyState.ok || !legacyState.value.profiles.some((profile) => profile.id === 'legacy')) throw new Error('legacy state path was not read')
const legacyRetired = await waitForValue(
  () => ({
    state: (() => { try { return JSON.parse(readFileSync(stateFile, 'utf8')) } catch { return null } })(),
    legacyExists: existsSync(testHome + '/context-presets/state.json'),
    migratedExists: existsSync(testHome + '/context-presets/state.json.migrated'),
  }),
  (snapshot) => snapshot.state && snapshot.state.version === 6 && snapshot.state.profiles && snapshot.state.profiles.legacy
    && !snapshot.legacyExists && snapshot.migratedExists,
  'legacy state was not migrated and retired',
)
const migratedFromLegacy = JSON.parse(readFileSync(stateFile, 'utf8'))
if (!legacyRetired.state.profiles.legacy) throw new Error('legacy state was not read')
if (migratedFromLegacy.version !== 6 || !migratedFromLegacy.profiles.legacy) throw new Error('legacy state was not migrated to storages/context-presets')
if (!existsSync(testHome + '/context-presets/state.json.migrated') || existsSync(testHome + '/context-presets/state.json')) throw new Error('migrated state source was not retired')
if (migratedFromLegacy.bindings[0].workspace !== 'C:/tmp') throw new Error('legacy state bindings were lost during migration')
const legacyDelete = await legacyHost.call('delete-profile', { id: 'legacy' })
if (legacyDelete.ok !== false) throw new Error('deleting the only remaining profile tree was allowed')
console.log('LEGACY STORAGE MIGRATION OK', JSON.stringify(migratedFromLegacy.bindings))

// --- a corrupt state stays read-only; parser excerpts must never reach logs -------
const corruptWarnings = []
const originalCorruptWarn = console.warn
console.warn = (...args) => { corruptWarnings.push(args.map(String).join(' ')) }
try {
  // V8 quotes the text next to the unexpected token, even in a truncated error.
  const corruptText = '{"prefix":#"SENTRY_PRIVATE"}'
  writeFileSync(stateFile, corruptText)
  writeFileSync(testHome + '/storages/context-presets/catalog.json', '{"text":#"SENTRY_CAPTURE"}')
  const corruptHost = makeHostCtx()
  apply(corruptHost.ctx)
  const corruptRead = await corruptHost.call('state', {})
  if (!corruptRead.ok) throw new Error('corrupt state did not stay readable')
  const corruptWrite = await corruptHost.call('save-profile', {
    profile: { id: 'corrupt-write', label: 'Corrupt write', sections: { mode: 'all', names: [], replace: {} }, contexts: { mode: 'all', names: [], replace: {} }, skills: { mode: 'all', names: [], replace: {} }, tools: { mode: 'all', names: [], replace: {} }, prompt: { prefix: '', suffix: '' } },
  })
  if (corruptWrite.ok !== false || !/could not be read/.test(corruptWrite.error.message)) throw new Error('corrupt state was overwritten: ' + JSON.stringify(corruptWrite))
  if (readFileSync(stateFile, 'utf8') !== corruptText) throw new Error('corrupt state bytes changed')
  console.log('CORRUPT STATE GUARD OK')

  // --- a corrupt legacy state is not migrated into defaults -----------------------
  rmSync(stateFile, { force: true })
  rmSync(testHome + '/context-presets', { recursive: true, force: true })
  mkdirSync(testHome + '/context-presets', { recursive: true })
  const legacyFile = testHome + '/context-presets/state.json'
  const legacyText = '{"prefix":"SENTRY_PRIVATE",}'
  writeFileSync(legacyFile, legacyText)
  const corruptLegacyHost = makeHostCtx()
  apply(corruptLegacyHost.ctx)
  await waitForValue(
    () => corruptWarnings,
    (lines) => lines.some((line) => line.includes('[context-presets] state JSON parse failed') && line.includes('path=' + legacyFile)),
    'corrupt legacy state was not parsed',
  )
  if (existsSync(stateFile)) throw new Error('corrupt legacy state produced a default primary')
  if (readFileSync(legacyFile, 'utf8') !== legacyText) throw new Error('corrupt legacy state was renamed or rewritten')
  console.log('CORRUPT LEGACY GUARD OK')

  const parseWarnings = corruptWarnings.filter((line) => line.includes('[context-presets] state JSON parse failed'))
  for (const path of [stateFile, legacyFile]) {
    if (!parseWarnings.some((line) => line.includes('path=' + path) && line.includes('type=SyntaxError'))) {
      throw new Error('state parse warning lacks path or error type')
    }
  }
  if (!parseWarnings.some((line) => line.includes('path=' + legacyFile) && line.includes('position=' + legacyText.indexOf('}')))) {
    throw new Error('state parse warning lost the numeric offset')
  }
  if (corruptWarnings.some((line) => line.includes('SENTRY') || line.includes('catalog.json'))
    || parseWarnings.some((line) => /message=|stack=/.test(line))) throw new Error('unsafe state parse warning or noisy catalog fallback')
  console.log('STORAGE PARSE LOG PRIVACY OK')
} finally {
  console.warn = originalCorruptWarn
}

// --- a v3 document with 200 workspace + 1 model row migrates in full ------------
const manyBindings = {
  version: 3,
  defaultProfile: 'p',
  profiles: { p: { id: 'p', label: 'P' } },
  workspaceBindings: [],
  bindings: [{ id: 'm1', model: 'deepseek-flash', profile: 'p' }],
  sessions: {},
}
for (let index = 0; index < 200; index += 1) manyBindings.workspaceBindings.push({ id: 'w' + index, path: '/w/' + index, profile: 'p' })
writeFileSync(stateFile, JSON.stringify(manyBindings))
const capacityHost = makeHostCtx()
apply(capacityHost.ctx)
const capacityState = await capacityHost.call('state', {})
if (capacityState.value.bindings.length !== 201) throw new Error('v3 bindings truncated on load: ' + capacityState.value.bindings.length)
if (!capacityState.value.bindings.some((row) => row.model === 'deepseek-flash')) throw new Error('v3 model binding was lost')
const capacityFile = await waitForValue(
  () => { try { return JSON.parse(readFileSync(stateFile, 'utf8')) } catch { return null } },
  (doc) => doc && doc.version === 6 && Array.isArray(doc.bindings) && doc.bindings.length === 201,
  'v3 bindings were not persisted',
)
if (capacityFile.bindings.length !== 201) throw new Error('v3 bindings truncated on persist: ' + capacityFile.bindings.length)
console.log('BINDING MIGRATION CAPACITY OK', capacityFile.bindings.length)

// --- a large edit is saved in full, not rejected or truncated -------------------
const overCapacity = await capacityHost.call('apply', {
  format: 'unified',
  bindings: Array.from({ length: 401 }, (_, index) => ({ id: 'over-' + index, model: 'm' + index, profile: 'p' })),
})
if (!overCapacity.ok) throw new Error('large binding edit was rejected: ' + JSON.stringify(overCapacity))
if (overCapacity.value.bindings.length !== 401) throw new Error('large binding edit was truncated: ' + overCapacity.value.bindings.length)
if (JSON.parse(readFileSync(stateFile, 'utf8')).bindings.length !== 401) throw new Error('large binding edit was not persisted')
console.log('BINDING LARGE TABLE OK')

// --- an old client that sends both arrays keeps both halves --------------------
await capacityHost.call('apply', {
  format: 'unified',
  bindingsBaseRev: await bindingsRevFrom(capacityHost.call),
  bindings: [
    { id: 'seed-w', workspace: '/seed', model: '', profile: 'p' },
    { id: 'seed-m', workspace: '', model: 'seed-model', profile: 'p' },
  ],
})
const dualApply = await capacityHost.call('apply', {
  bindingsBaseRev: await bindingsRevFrom(capacityHost.call),
  workspaceBindings: [{ id: 'legacy-w', path: '/legacy', profile: 'p' }],
  bindings: [{ id: 'legacy-m', model: 'legacy-model', profile: 'p' }],
})
if (!dualApply.ok) throw new Error('dual legacy apply failed: ' + JSON.stringify(dualApply.error))
const dualIds = dualApply.value.bindings.map((row) => row.id)
if (!dualIds.includes('legacy-w') || !dualIds.includes('legacy-m')) throw new Error('dual legacy apply lost a half: ' + JSON.stringify(dualIds))
if (dualIds.includes('seed-w') || dualIds.includes('seed-m')) throw new Error('dual legacy apply kept replaced rows: ' + JSON.stringify(dualIds))
console.log('LEGACY DUAL ARRAY OK', JSON.stringify(dualIds))

// --- editing a profile with a matching id updates it instead of rejecting ------
const createProfile = { id: 'race', label: 'Race', sections: { mode: 'all', names: [], replace: {} }, contexts: { mode: 'all', names: [], replace: {} }, skills: { mode: 'all', names: [], replace: {} }, tools: { mode: 'all', names: [], replace: {} }, prompt: { prefix: '', suffix: '' } }
const firstCreate = await capacityHost.call('save-profile', { profile: createProfile, createOnly: true })
if (!firstCreate.ok) throw new Error('first create failed: ' + JSON.stringify(firstCreate.error))
const secondCreate = await capacityHost.call('save-profile', { profile: { ...createProfile, label: 'Race 2' }, createOnly: true })
if (!secondCreate.ok) throw new Error('duplicate id save was rejected: ' + JSON.stringify(secondCreate))
if (JSON.parse(readFileSync(stateFile, 'utf8')).profiles.race.label !== 'Race 2') throw new Error('matching id did not update the profile')
console.log('PROFILE UPSERT OK')

// --- an offline session keeps its saved workspace on a model switch ------------
writeFileSync(stateFile, JSON.stringify({
  version: 5,
  defaultProfile: 'default',
  profiles: {
    default: { id: 'default', label: 'Default' },
    other: { id: 'other', label: 'Other' },
  },
  bindings: [{ id: 'b1', workspace: '/saved', model: 'm*', profile: 'other' }],
  sessions: { s1: { profile: 'other', mode: 'auto', model: 'm1', workspace: '/saved', at: 1 } },
}))
const offlineHost = makeHostCtx()
apply(offlineHost.ctx)
const offlineSwitch = await offlineHost.call('sync-selection', { session: 's1', selection: { model: 'm2' } })
if (!offlineSwitch.ok) throw new Error('offline model switch failed: ' + JSON.stringify(offlineSwitch.error))
if (offlineSwitch.value.resolved !== 'other') throw new Error('offline model switch fell back to ' + offlineSwitch.value.resolved)
if (offlineSwitch.value.workspace !== '/saved') throw new Error('offline model switch lost its workspace: ' + offlineSwitch.value.workspace)
const offlineFile = JSON.parse(readFileSync(stateFile, 'utf8'))
if (offlineFile.sessions.s1.workspace !== '/saved') throw new Error('offline model switch erased the saved workspace')
console.log('OFFLINE WORKSPACE REPIN OK')

// --- DSH 0.3 host shape: getAll() tools, grouped prompt layers, toolStep --------
function makeModernHostCtx() {
  let modernRpc = null
  const modernHandlers = new Map()
  const modernAgents = new Map()
  const modernPresetKey = { modernPreset: true }
  const modernRestrictedTools = []
  const modernRestrictAttempts = []
  const modernShadowedContexts = []
  const modernSkillRegistrations = []
  const modernOn = (event, fn) => {
    const list = modernHandlers.get(event) || []
    list.push(fn)
    modernHandlers.set(event, list)
    return () => {}
  }
  const modernRunCode = { name: 'run_code', description: 'run', parameters: { type: 'object' } }
  const modernTool = { name: 'modern_tool', description: 'modern tool', parameters: { type: 'object' } }
  const modernConditional = { name: 'conditional_modern', description: 'conditional modern', parameters: { type: 'object' } }
  const modernMcp = { name: 'mcp__modern__search', description: 'modern search', parameters: { type: 'object' } }
  const modernGlobalLayer = {
    sections: new Map([['harness:identity', [{ definition: { name: 'harness:identity', order: -1000, text: 'modern identity' } }]]]),
    contexts: { values: () => [] },
    tools: { entries: () => new Map([['run_code', modernRunCode], ['mcp__modern__search', modernMcp]]).entries() },
  }
  const modernScopedLayer = {
    sections: new Map([
      ['modern:preset-section', [{ definition: { name: 'modern:preset-section', order: 60, text: 'modern preset section' } }]],
    ]),
    contexts: { values: () => [] },
    tools: { entries: () => new Map([['modern_tool', modernTool], ['conditional_modern', modernConditional]]).entries() },
  }
  const modernLayers = {
    global: modernGlobalLayer,
    scoped: new Map([[modernPresetKey, modernScopedLayer]]),
    merge(scope, pick) {
      const merged = new Map(pick(modernGlobalLayer).entries())
      // The real ScopedLayers walks the scope chain; this fixture represents
      // an agent whose chain includes the preset layer.
      const layer = scope !== undefined ? modernScopedLayer : undefined
      if (layer !== undefined) for (const [name, value] of pick(layer).entries()) merged.set(name, value)
      return merged
    },
  }
  const modernToolsService = {
    layers: modernLayers,
    getAll(scope) {
      // A PTC-like root: only run_code is a root entry. The plugin must still
      // discover scoped/registered tools from layers for inventory/capture.
      if (scope === undefined) return [modernRunCode, modernMcp]
      return [modernRunCode]
    },
    restrict({ deny }) {
      modernRestrictAttempts.push([...(deny || [])])
      if ((deny || []).includes('run_code')) {
        throw new Error('tools.restrict() cannot name reserved PTC program entry "run_code"; restrict the tools programs call instead')
      }
      modernRestrictedTools.push(...(deny || []))
      return () => {}
    },
  }
  const modernAgentTools = {
    getAll: (scope) => modernToolsService.getAll(scope),
    layers: modernLayers,
    restrict: (filter) => modernToolsService.restrict(filter),
  }
  const modernSkillsService = {
    list: async () => [{ name: 'modern-skill', description: 'Modern skill', provider: 'dsh-skill' }],
    register: (skill) => { modernSkillRegistrations.push(skill); return () => {} },
  }
  const modernSystemPrompt = {
    layers: {
      ...modernLayers,
      merge(scope, pick) {
        if (pick(modernGlobalLayer) === modernGlobalLayer.contexts) {
          return new Map([
            ['working-directory:current', { order: 10, required: true, text: 'cwd' }],
            ['modern:ctx', { order: 20, required: false, text: 'old ctx' }],
          ])
        }
        return modernLayers.merge(scope, pick)
      },
    },
    assemble: async () => ({
      sections: [
        { name: 'harness:identity', order: -1000, text: 'modern identity' },
        { name: 'modern:preset-section', order: 60, text: 'modern preset section' },
      ],
      contexts: [{ name: 'working-directory:current', text: 'cwd' }, { name: 'modern:ctx', text: 'modern ctx' }],
      tools: [modernRunCode],
      variables: {},
    }),
    context(entry) { modernShadowedContexts.push(entry); return () => {} },
  }
  const modernAgentPresets = {
    compositionInventory: async () => [{ id: 'modern-preset', rows: [] }],
    acquireScope: async () => ({ key: modernPresetKey, [Symbol.asyncDispose]: async () => {} }),
    composedPreset: () => 'modern-preset',
    presetForSession: () => 'modern-preset',
  }
  const modernSession = {
    id: 'session-modern',
    header: { cwd: '/modern' },
    surface: { nodes: [] },
    eventAt: () => undefined,
    snapshotEvents: () => [],
  }
  const modernAgent = {
    session: modernSession,
    model: { current: () => ({ provider: 'cpa', model: 'modern-model' }) },
    ctx: {
      on: (event, fn) => modernOn('agent:' + event, fn),
      effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
      inject(deps, callback) {
        callback({
          tools: modernAgentTools,
          skills: modernSkillsService,
          systemPrompt: modernSystemPrompt,
          effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
        })
        return { dispose: async () => {} }
      },
    },
  }
  modernAgents.set('session-modern', modernAgent)
  const modernCtx = {
    on: modernOn,
    get(name) {
      if (name === 'skills') return modernSkillsService
      if (name === 'agentPresets') return modernAgentPresets
      if (name === 'agents') return { get: (id) => modernAgents.get(id), list: () => [...modernAgents.values()] }
      if (name === 'sessions') return { get: (id) => (id === 'session-modern' ? modernSession : undefined), list: () => [modernSession] }
      if (name === 'workspaceRegistry') return { list: () => [] }
      if (name === 'sessionProjections') return { getProjections: () => ({ values: { modelSelection: { next: null, lastUsed: null } } }) }
      return undefined
    },
    systemPrompt: modernSystemPrompt,
    tools: modernToolsService,
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    inject(deps, callback) {
      callback({
        tools: modernAgentTools,
        skills: modernSkillsService,
        connection: {
          rpc: {
            handle(channel, handler) {
              if (!deps.includes('webServer')) throw new Error('connection: RPC channels require a WebServer')
              modernRpc = { channel, handler }
              return () => Promise.resolve()
            },
          },
        },
        effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
      })
    },
  }
  const callOn = async (method, payload) => {
    if (modernRpc === null) throw new Error('modern Host did not register the RPC channel')
    if (modernRpc.channel !== '/context-presets-rpc') throw new Error('modern RPC channel wrong: ' + modernRpc.channel)
    return modernRpc.handler(method, payload, new AbortController().signal, { principal: { kind: 'owner' } })
  }
  return {
    ctx: modernCtx,
    call: callOn,
    handlers: modernHandlers,
    agent: modernAgent,
    restrictedTools: modernRestrictedTools,
    restrictAttempts: modernRestrictAttempts,
    shadowedContexts: modernShadowedContexts,
    skillRegistrations: modernSkillRegistrations,
  }
}
const modernHost = makeModernHostCtx()
apply(modernHost.ctx)
for (const fn of modernHost.handlers.get('agent/created') || []) await fn({ agent: modernHost.agent, source: 'startup' })
const modernScan = await modernHost.call('rescan', {})
if (!modernScan.ok || !modernScan.value.capture) throw new Error('modern rescan failed')
const modernSections = modernScan.value.capture.sections
const modernPresetSection = modernSections.find((row) => row.name === 'modern:preset-section')
if (!modernPresetSection || modernPresetSection.origin !== 'preset' || modernPresetSection.provider !== 'modern-preset') {
  throw new Error('0.3 grouped prompt layer section missing: ' + JSON.stringify(modernPresetSection))
}
const modernToolRows = modernScan.value.capture.tools
const modernToolRow = modernToolRows.find((row) => row.name === 'modern_tool')
if (!modernToolRow || modernToolRow.origin !== 'preset' || modernToolRow.provider !== 'modern-preset' || !modernToolRow.preview.includes('modern tool')) {
  throw new Error('0.3 direct ToolDefinition layer row missing: ' + JSON.stringify(modernToolRow))
}
if (!modernToolRows.some((row) => row.name === 'mcp__modern__search')) throw new Error('0.3 getAll() global tool missing from inventory')
const modernProfile = {
  id: 'modern-profile', label: 'Modern profile', description: '',
  sections: { mode: 'all', names: [], replace: {} },
  contexts: { mode: 'except', names: ['modern:ctx'], replace: {} },
  skills: { mode: 'except', names: ['modern-skill'], replace: {} },
  tools: { mode: 'except', names: ['run_code', 'modern_tool'], replace: {} },
  prompt: { prefix: '', suffix: '' },
}
const modernSaved = await modernHost.call('save-profile', { profile: modernProfile })
if (!modernSaved.ok) throw new Error('modern profile save failed: ' + JSON.stringify(modernSaved.error))
const modernPinned = await modernHost.call('set-session', { session: 'session-modern', profile: 'modern-profile' })
if (!modernPinned.ok) throw new Error('modern profile pin failed')
if (!modernHost.restrictedTools.includes('modern_tool')) throw new Error('0.3 tool restriction was not applied: ' + JSON.stringify(modernHost.restrictedTools))
if (modernHost.restrictedTools.includes('run_code')) throw new Error('0.3 restrict() kept reserved run_code after filtering')
if (modernHost.restrictAttempts.some((list) => list.includes('run_code'))) throw new Error('0.3 restrict() was asked to deny reserved run_code')
if (!modernHost.restrictAttempts.some((list) => list.includes('modern_tool'))) throw new Error('0.3 restriction attempt missing denied tools')
if (!modernHost.skillRegistrations.some((skill) => skill.name === 'modern-skill' && skill.source === 'runtime')) {
  throw new Error('0.3 skill shadow missing runtime source: ' + JSON.stringify(modernHost.skillRegistrations))
}
if (!modernHost.shadowedContexts.some((entry) => entry.name === 'modern:ctx' && entry.text === '')) {
  throw new Error('0.3 context shadow missing: ' + JSON.stringify(modernHost.shadowedContexts))
}
const modernAssembly = {
  sections: [
    { name: 'harness:identity', order: -1000, text: 'modern identity' },
    { name: 'modern:preset-section', order: 60, text: 'modern preset section' },
  ],
  contexts: [{ name: 'working-directory:current', text: 'cwd' }, { name: 'modern:ctx', text: 'modern ctx' }],
  variables: { model: 'modern-model' },
}
const modernWaterfall = (modernHost.handlers.get('system-prompt/assemble') || [])[0]
const modernStepContext = {
  agent: modernHost.agent,
  scope: modernHost.agent,
  modelSelection: { provider: 'cpa', model: 'modern-model' },
  toolStep: { declarations: [{ name: 'run_code', description: 'run', parameters: { type: 'object' } }] },
}
const modernOut = await modernWaterfall(modernAssembly, modernStepContext, async () => modernAssembly)
if (!modernOut.sections.some((section) => section.name === 'harness:identity')) throw new Error('modern waterfall lost its sections')
for (const fn of modernHost.handlers.get('agent:session/event') || []) fn(modernHost.agent.session, { type: 'step/start', data: {} })
const modernState = await modernHost.call('state', { session: 'session-modern' })
if (!modernState.ok) throw new Error('modern state failed: ' + JSON.stringify(modernState.error))
const modernCaptureTools = modernState.value.capture.tools
const modernCaptureTool = modernCaptureTools.find((row) => row.name === 'modern_tool')
if (!modernCaptureTool || modernCaptureTool.blocked !== true || modernCaptureTool.on !== false || modernCaptureTool.present !== true) {
  throw new Error('modern tool capture state wrong: ' + JSON.stringify(modernCaptureTool))
}
const modernConditionalRow = modernCaptureTools.find((row) => row.name === 'conditional_modern')
if (!modernConditionalRow || modernConditionalRow.on !== false || modernConditionalRow.present !== true || modernConditionalRow.blocked !== false) {
  throw new Error('0.3 toolStep admission was not applied: ' + JSON.stringify(modernConditionalRow))
}
const modernRunCodeRow = modernCaptureTools.find((row) => row.name === 'run_code')
if (!modernRunCodeRow || modernRunCodeRow.on !== true) throw new Error('0.3 admitted root tool state wrong: ' + JSON.stringify(modernRunCodeRow))
const modernError = await modernHost.call('save-profile', { profile: { label: 'x' } })
if (modernError.ok !== false || modernError.error.code !== 'context-presets/error' || typeof modernError.error.message !== 'string') {
  throw new Error('0.3 rpc.handle error result malformed: ' + JSON.stringify(modernError))
}
console.log('MODERN HOST COMPAT OK', JSON.stringify({
  sections: modernSections.map((row) => row.name),
  tools: modernToolRows.map((row) => [row.name, row.origin]),
  restricted: modernHost.restrictedTools,
}))

// Both scope paths must distinguish the installed DSH duplicate diagnostic
// from an arbitrary provider failure, and retry only that failed effect.
for (const scope of ['injected', 'direct']) {
  const systemPrompt = modernHost.ctx.systemPrompt
  const originalMerge = systemPrompt.layers.merge
  const originalContext = systemPrompt.context
  const attempts = []
  const warnings = []
  const originalWarn = console.warn
  if (scope === 'direct') modernHost.agent.ctx.get = (name) => modernHost.ctx[name]
  systemPrompt.layers.merge = function (agent, pick) {
    const layers = originalMerge.call(this, agent, pick)
    if (layers.has('modern:ctx')) layers.set('modern:owned', { order: 25, text: 'private provider text' })
    return layers
  }
  systemPrompt.context = (shadow) => {
    attempts.push(shadow.name)
    if (shadow.name === 'modern:owned') throw new Error('prompt context "modern:owned" is already registered in this scope')
    if (shadow.name === 'modern:ctx' && attempts.filter((name) => name === shadow.name).length <= 2) {
      throw new Error('prompt context "modern:ctx" is already registered in this scope: ' + shadow.text)
    }
    return originalContext(shadow)
  }
  console.warn = (line) => warnings.push(line)
  try {
    const shadowProfile = { ...modernProfile, contexts: {
      mode: 'except', names: ['working-directory:current', 'modern:owned'], replace: { 'modern:ctx': 'PRIVATE_SHADOW_TEXT' },
    } }
    if (!(await modernHost.call('save-profile', { profile: shadowProfile })).ok) throw new Error('shadow retry fixture failed')
    for (let step = 0; step < 3; step++) {
      if (!(await modernHost.call('sync-selection', { session: 'session-modern', view: 'chip' })).ok) throw new Error('shadow retry apply failed')
    }
    const expected = 'working-directory:current,modern:ctx,modern:owned,modern:ctx,modern:ctx'
    if (attempts.join(',') !== expected) throw new Error(scope + ' retried the wrong shadows: ' + attempts.join(','))
    if (warnings.length !== 1 || !warnings[0].includes('[context-presets] context shadow failed')
      || !warnings[0].includes('scope=' + scope) || !warnings[0].includes('context=modern:ctx')
      || !warnings[0].includes('session=session-modern') || warnings[0].includes('PRIVATE_SHADOW_TEXT')) {
      throw new Error(scope + ' unsafe or duplicate shadow diagnostics: ' + JSON.stringify(warnings))
    }
  } finally {
    console.warn = originalWarn
    systemPrompt.layers.merge = originalMerge
    systemPrompt.context = originalContext
    delete modernHost.agent.ctx.get
  }
}
console.log('CONTEXT SHADOW FAILURE + RETRY OK')

// --- DSH 0.3 complete prompt section + included tool registries ----------------
function makeCompleteHostCtx() {
  let completeRpc = null
  const completeHandlers = new Map()
  const completeAgents = new Map()
  const completeShadows = []
  const completeContexts = []
  const completeRestricted = []
  const docTool = { name: 'document_render', description: 'render doc', parameters: { type: 'object' } }
  const runCode = { name: 'run_code', description: 'run', parameters: { type: 'object' } }
  const completeOn = (event, fn) => {
    const list = completeHandlers.get(event) || []
    list.push(fn)
    completeHandlers.set(event, list)
    return () => {}
  }
  const sections = new Map([
    ['harness:identity', [{ definition: { name: 'harness:identity', order: -1000, text: 'identity' } }]],
    ['deployment:persona-prefix', [{ definition: { name: 'deployment:persona-prefix', order: 0, text: 'Complete persona', complete: true } }]],
  ])
  const contexts = named([])
  const variables = named([['model', () => 'complete-model']])
  const includes = {
    values: () => new Map([['doc-registry', { getAll: (scope) => [docTool] }]]).values(),
  }
  const globalLayer = { sections, contexts, tools: named([]), includes, variables }
  const layers = {
    global: globalLayer,
    scoped: new Map(),
    merge(scope, pick) {
      const out = new Map()
      for (const layer of [globalLayer]) {
        const table = pick(layer)
        if (table && typeof table.entries === 'function') for (const [name, value] of table.entries()) out.set(name, value)
      }
      return out
    },
    chainLayers() { return [] },
  }
  const systemPrompt = {
    layers,
    section(section) { completeShadows.push(section); return () => {} },
    context(entry) { completeContexts.push(entry); return () => {} },
    async assemble(context = {}) {
      return {
        sections: [
          { name: 'harness:identity', order: -1000, text: 'identity' },
          { name: 'deployment:persona-prefix', order: 0, text: 'Complete persona', complete: true },
        ],
        contexts: [],
        tools: [runCode],
        variables: { model: 'complete-model' },
      }
    },
  }
  const toolsService = {
    layers: { global: { tools: named([]), includes }, scoped: new Map(), chainLayers: () => [], merge: () => new Map() },
    getAll: () => [runCode],
    restrict: ({ deny }) => { completeRestricted.push(...(deny || [])); return () => {} },
  }
  const agentTools = {
    getAll: () => [runCode],
    layers: toolsService.layers,
    restrict: (filter) => toolsService.restrict(filter),
  }
  const skills = { list: async () => [], register: () => () => {} }
  const completeSession = {
    id: 'session-complete',
    header: { id: 'session-complete', cwd: '/complete' },
    surface: { nodes: [] },
    inheritedEventCount: 0,
    eventAt: () => undefined,
    snapshotEvents: () => [],
  }
  const completeAgent = {
    session: completeSession,
    model: { current: () => ({ provider: 'cpa', model: 'complete-model' }) },
    ctx: {
      on: (event, fn) => completeOn('agent:' + event, fn),
      effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
      inject(deps, callback) {
        callback({
          tools: agentTools,
          skills,
          systemPrompt,
          effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
        })
        return { dispose: async () => {} }
      },
    },
  }
  completeAgents.set('session-complete', completeAgent)
  const completeCtx = {
    on: completeOn,
    get(name) {
      if (name === 'skills') return skills
      if (name === 'agents') return { get: (id) => completeAgents.get(id), list: () => [...completeAgents.values()] }
      if (name === 'sessions') return { get: (id) => (id === 'session-complete' ? completeSession : undefined), list: () => [completeSession] }
      if (name === 'sessionProjections') return { getProjections: () => ({ values: { modelSelection: { next: null, lastUsed: null } } }) }
      return undefined
    },
    systemPrompt,
    tools: toolsService,
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    inject(deps, callback) {
      callback({
        tools: agentTools,
        skills,
        connection: {
          rpc: {
            handle(channel, handler) {
              if (!deps.includes('webServer')) throw new Error('connection: RPC channels require a WebServer')
              completeRpc = { channel, handler }
              return () => Promise.resolve()
            },
          },
        },
        effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
      })
    },
  }
  const callOn = async (method, payload) => {
    if (completeRpc === null) throw new Error('complete host RPC not registered')
    return completeRpc.handler(method, payload, new AbortController().signal, { principal: { kind: 'owner' } })
  }
  return { ctx: completeCtx, call: callOn, handlers: completeHandlers, agent: completeAgent, shadows: completeShadows, contexts: completeContexts, restricted: completeRestricted }
}
const completeHost = makeCompleteHostCtx()
apply(completeHost.ctx)
for (const fn of completeHost.handlers.get('agent/created') || []) await fn({ agent: completeHost.agent, source: 'startup' })
const completeWaterfall = (completeHost.handlers.get('system-prompt/assemble') || [])[0]
const completeStepStart = () => {
  for (const fn of completeHost.handlers.get('agent:session/event') || []) {
    fn(completeHost.agent.session, { type: 'step/start', data: {} })
  }
}
const completeAssembly = {
  sections: [
    { name: 'harness:identity', order: -1000, text: 'identity' },
    { name: 'deployment:persona-prefix', order: 0, text: 'Complete persona', complete: true },
  ],
  contexts: [],
  variables: { model: 'complete-model' },
}
const completeContext = { agent: completeHost.agent, scope: completeHost.agent, modelSelection: { provider: 'cpa', model: 'complete-model' } }
const completeOut = await completeWaterfall(completeAssembly, completeContext, async () => completeAssembly)
completeStepStart()
if (completeOut.sections.length !== 1 || completeOut.sections[0].name !== 'deployment:persona-prefix') {
  throw new Error('complete section did not remain the sole waterfall section: ' + JSON.stringify(completeOut.sections))
}
const completeState = await completeHost.call('state', { session: 'session-complete' })
if (!completeState.ok) throw new Error('complete state failed: ' + JSON.stringify(completeState.error))
const completeCaptureSections = completeState.value.capture.sections
if (completeCaptureSections.length !== 1 || completeCaptureSections[0].name !== 'deployment:persona-prefix' || completeCaptureSections[0].on !== true) {
  throw new Error('complete capture did not list only the effective section: ' + JSON.stringify(completeCaptureSections))
}
const completeScan = await completeHost.call('rescan', {})
if (!completeScan.ok || !completeScan.value.capture.tools.some((row) => row.name === 'document_render')) {
  throw new Error('included tool registry missing from global inventory: ' + JSON.stringify(completeScan.value && completeScan.value.capture.tools.map((row) => row.name)))
}
const completeProfile = (id, patch) => ({
  id, label: id, description: '',
  sections: { mode: 'all', names: [], replace: {} },
  contexts: { mode: 'all', names: [], replace: {} },
  skills: { mode: 'all', names: [], replace: {} },
  tools: { mode: 'all', names: [], replace: {} },
  messages: { mode: 'all', names: [], replace: {} },
  prompt: { prefix: '', suffix: '' },
  ...patch,
})
async function pinComplete(profile) {
  const saved = await completeHost.call('save-profile', { profile })
  if (!saved.ok) throw new Error('complete profile save failed: ' + JSON.stringify(saved.error))
  const pinned = await completeHost.call('set-session', { session: 'session-complete', profile: profile.id })
  if (!pinned.ok) throw new Error('complete profile pin failed: ' + JSON.stringify(pinned.error))
  return completeHost.shadows[completeHost.shadows.length - 1]
}
const disableShadow = await pinComplete(completeProfile('complete-off', { sections: { mode: 'except', names: ['deployment:persona-prefix'], replace: {} } }))
if (!disableShadow || disableShadow.name !== 'deployment:persona-prefix' || disableShadow.complete !== false || disableShadow.text !== 'Complete persona' || disableShadow.__contextPresetsShadow !== true) {
  throw new Error('complete disable shadow wrong: ' + JSON.stringify(disableShadow))
}
const replaceShadow = await pinComplete(completeProfile('complete-replace', { sections: { mode: 'all', names: [], replace: { 'deployment:persona-prefix': 'Replaced persona' } } }))
if (!replaceShadow || replaceShadow.complete !== true || replaceShadow.text !== 'Replaced persona') {
  throw new Error('complete replace shadow wrong: ' + JSON.stringify(replaceShadow))
}
async function captureCompleteSection(sectionText) {
  const capturedAssembly = {
    sections: [{ name: 'deployment:persona-prefix', order: 0, text: sectionText, complete: true }],
    contexts: [],
    variables: { model: 'complete-model' },
  }
  await completeWaterfall(
    capturedAssembly,
    { agent: completeHost.agent, scope: completeHost.agent, modelSelection: { provider: 'cpa', model: 'complete-model' } },
    async () => capturedAssembly,
  )
  completeStepStart()
  const res = await completeHost.call('state', { session: 'session-complete' })
  if (!res.ok) throw new Error('complete capture state failed: ' + JSON.stringify(res.error))
  const row = res.value.capture.sections.find((item) => item.name === 'deployment:persona-prefix')
  const text = await completeHost.call('entry-text', { session: 'session-complete', channel: 'sections', name: 'deployment:persona-prefix' })
  if (!text.ok || !text.value) throw new Error('complete capture entry-text failed: ' + JSON.stringify(text))
  return { ...row, source: text.value.source, text: text.value.text }
}
const replacedCapture = await captureCompleteSection('Replaced persona')
if (!replacedCapture || replacedCapture.on !== true || replacedCapture.overridden !== true
  || replacedCapture.text !== 'Replaced persona' || replacedCapture.source !== 'Complete persona') {
  throw new Error('complete replace capture wrong: ' + JSON.stringify(replacedCapture))
}
const prefixShadow = await pinComplete(completeProfile('complete-prefix', { prompt: { prefix: 'P {{model}} {{unknown}}', suffix: '' } }))
if (!prefixShadow || prefixShadow.complete !== true || prefixShadow.text !== 'P complete-model {{unknown}}' || prefixShadow.interpolate !== false) {
  throw new Error('complete prefix shadow wrong: ' + JSON.stringify(prefixShadow))
}
const prefixCapture = await captureCompleteSection('P complete-model {{unknown}}')
if (!prefixCapture || prefixCapture.on !== true || prefixCapture.overridden !== true
  || prefixCapture.text !== 'P complete-model {{unknown}}' || prefixCapture.source !== 'Complete persona') {
  throw new Error('complete prefix capture wrong: ' + JSON.stringify(prefixCapture))
}
const prefixOffShadow = await pinComplete(completeProfile('complete-prefix-off', {
  sections: { mode: 'except', names: ['deployment:persona-prefix'], replace: {} },
  prompt: { prefix: 'Only prefix', suffix: '' },
}))
if (!prefixOffShadow || prefixOffShadow.complete !== false || prefixOffShadow.text !== 'Only prefix') {
  throw new Error('complete prefix+disable shadow wrong: ' + JSON.stringify(prefixOffShadow))
}
console.log('COMPLETE SECTION + INCLUDED TOOLS OK', JSON.stringify({
  sections: completeCaptureSections.map((row) => row.name),
  shadows: completeHost.shadows.map((entry) => [entry.name, entry.complete, entry.text]),
}))

// --- direct scoped services: model/preset switch order, own-scope tools, PTC bindings, shadow isolation ---
function makeDirectHostCtx() {
  let directRpc = null
  const directHandlers = new Map()
  const directAgents = new Map()
  const directSessions = new Map()
  const scopeParents = new Map()
  const sessionPresets = new Map()
  const presetKeys = { chat: { presetKey: 'chat' }, standard: { presetKey: 'standard' }, ptc: { presetKey: 'ptc' } }
  const keyToPresetId = new Map(Object.entries(presetKeys).map(([id, key]) => [key, id]))
  const hostPresets = {
    chat: {
      root: 'native',
      sections: [
        { name: 'deployment:persona-prefix', order: 0, text: 'Chat persona', complete: true },
      ],
      contexts: [],
      tools: ['chat_tool', 'route_tool'],
      skills: [{ name: 'chat-skill', description: 'Chat skill', provider: 'chat' }],
    },
    standard: {
      root: 'native',
      sections: [
        { name: 'deployment:persona-prefix', order: 0, text: 'Standard persona' },
        { name: 'tool:standard', order: 1100, text: 'Use standard.' },
      ],
      contexts: [
        { name: 'harness:source', order: 30, text: 'standard source' },
      ],
      tools: ['standard_tool', 'shared_tool'],
      skills: [{ name: 'office', description: 'Create office files', provider: 'office' }],
    },
    ptc: {
      root: 'ptc',
      sections: [
        { name: 'tools:sdk', order: 5000, text: 'SDK declarations' },
      ],
      contexts: [],
      tools: ['sdk_example', 'shared_tool'],
      skills: [],
    },
  }
  const toolDef = (name) => ({ name, description: name + ' tool', parameters: { type: 'object' } })
  const runCode = toolDef('run_code')

  const makeLayer = () => ({
    sections: new Map(),
    contexts: new Map(),
    tools: new Map(),
    includes: new Map(),
    variables: new Map(),
    restrictions: [],
    guards: [],
    candidates(scope) {
      const out = new Map()
      for (const [name, definition] of this.tools) out.set(name, definition)
      for (const source of this.includes.values()) {
        try {
          for (const definition of source.getAll(scope)) if (definition && definition.name) out.set(definition.name, definition)
        } catch (error) { /* optional */ }
      }
      return out
    },
    admits(name) {
      for (const filter of this.restrictions) {
        const deny = filter.deny
        if (deny !== undefined && deny.has(name)) return false
        const allow = filter.allow
        if (allow !== undefined && !allow.has(name)) return false
      }
      return true
    },
  })
  const layers = {
    global: makeLayer(),
    scoped: new Map(),
    ensure(scope) {
      let layer = this.scoped.get(scope)
      if (layer === undefined) {
        layer = makeLayer()
        this.scoped.set(scope, layer)
      }
      return layer
    },
    peek(scope) { return scope === undefined ? undefined : this.scoped.get(scope) },
    chainLayers(scope) {
      const keys = []
      const seen = new Set()
      let cursor = scope
      while (cursor !== undefined && !seen.has(cursor)) {
        seen.add(cursor)
        keys.push(cursor)
        cursor = scopeParents.get(cursor)
      }
      keys.reverse()
      const out = []
      for (const key of keys) {
        const layer = this.scoped.get(key)
        if (layer !== undefined) out.push(layer)
      }
      return out
    },
    merge(scope, pick) {
      const out = new Map(pick(this.global).entries())
      for (const layer of this.chainLayers(scope)) {
        for (const [name, value] of pick(layer).entries()) out.set(name, value)
      }
      return out
    },
  }
  const addSection = (scope, section, registration = { definition: { ...section } }) => {
    const layer = scope === undefined ? layers.global : layers.ensure(scope)
    const list = layer.sections.get(registration.definition.name) || []
    list.push(registration)
    layer.sections.set(registration.definition.name, list)
    return () => {
      const current = layer.sections.get(registration.definition.name) || []
      const at = current.indexOf(registration)
      if (at >= 0) current.splice(at, 1)
      if (current.length === 0) layer.sections.delete(registration.definition.name)
    }
  }
  const addContext = (scope, entry) => {
    const layer = scope === undefined ? layers.global : layers.ensure(scope)
    const had = layer.contexts.has(entry.name)
    const previous = layer.contexts.get(entry.name)
    layer.contexts.set(entry.name, entry)
    return () => {
      if (had) layer.contexts.set(entry.name, previous)
      else layer.contexts.delete(entry.name)
    }
  }
  // Build the same scope-layer shape the host composes.
  layers.global.sections.set('harness:identity', [{ definition: { name: 'harness:identity', order: -1000, text: 'identity' } }])
  layers.global.sections.set('deployment:persona-prefix', [{ definition: { name: 'deployment:persona-prefix', order: 0, text: '' } }])
  layers.global.contexts.set('working-directory:current', { name: 'working-directory:current', order: 10, required: true, text: 'cwd' })
  layers.global.tools.set('run_code', runCode)
  layers.global.tools.set('global_tool', toolDef('global_tool'))
  layers.global.variables.set('model', (context) => context && context.modelSelection && context.modelSelection.model ? context.modelSelection.model : 'unknown')
  for (const [id, preset] of Object.entries(hostPresets)) {
    const scope = presetKeys[id]
    for (const section of preset.sections) addSection(scope, section)
    for (const context of preset.contexts) addContext(scope, context)
    for (const name of preset.tools) {
      layers.ensure(scope).tools.set(name, toolDef(name))
    }
  }

  const effectiveSections = (scope) => {
    const map = new Map()
    const apply = (layer) => {
      for (const [name, registrations] of layer.sections) {
        if (!Array.isArray(registrations)) continue
        for (const registration of registrations) {
          if (registration && registration.definition && typeof registration.definition.name === 'string') {
            map.set(name, registration.definition)
          }
        }
      }
    }
    apply(layers.global)
    for (const layer of layers.chainLayers(scope)) apply(layer)
    return map
  }
  const isPtcScope = (scope) => scope !== null && typeof scope === 'object' && scope.__directAgent === true
    && scope.presetId !== undefined && hostPresets[scope.presetId] && hostPresets[scope.presetId].root === 'ptc'
  function isObjectForTest(value) { return value !== null && typeof value === 'object' }
  const visibleDefs = (scope) => {
    if (isPtcScope(scope)) return [runCode]
    const chain = layers.chainLayers(scope)
    const own = layers.peek(scope)
    const inherited = new Map()
    const collect = (layer) => {
      if (!layer) return
      for (const [name, definition] of layer.candidates(scope)) inherited.set(name, definition)
    }
    collect(layers.global)
    for (const layer of chain) if (layer !== own) collect(layer)
    for (const name of [...inherited.keys()]) {
      if (!chain.every((layer) => typeof layer.admits !== 'function' || layer.admits(name))) inherited.delete(name)
    }
    if (own) {
      for (const [name, definition] of own.candidates(scope)) inherited.set(name, definition)
    }
    return [...inherited.values()]
  }
  const byName = (names) => [...layers.global.tools.values()]
    .concat(...[...layers.scoped.values()].map((layer) => [...layer.tools.values()]))
    .filter((definition, index, list) => list.findIndex((item) => item.name === definition.name) === index)
    .filter((definition) => names.includes(definition.name))

  const systemPrompt = {
    layers,
    getSectionOrder() { return 0 },
    section(shadow) {
      const layer = layers.ensure(shadow.__scopeAgent || shadow.__scopeAgent)
      // Called through a scoped wrapper below; this fallback is never reached by the plugin.
      return addSection(layer ? undefined : undefined, shadow)
    },
    context(entry) {
      return addContext(undefined, entry)
    },
    async assemble(options = {}) {
      const scope = options.scope
      const definitions = [...effectiveSections(scope).values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name)))
      const sections = definitions.map((definition) => {
        const text = typeof definition.text === 'function'
          ? definition.text({ scope, agent: scope, modelSelection: options.modelSelection })
          : definition.text
        return {
          name: definition.name,
          order: definition.order,
          text: String(text === undefined ? '' : text),
          ...(definition.complete === true ? { complete: true } : {}),
          ...(definition.interpolate !== undefined ? { interpolate: definition.interpolate } : {}),
        }
      })
      const complete = sections.find((section) => section.complete === true)
      const contexts = []
      for (const [name, entry] of layers.merge(scope, (layer) => layer.contexts)) {
        const text = typeof entry.text === 'function' ? entry.text({ scope, agent: scope }) : entry.text
        contexts.push({ name, text: String(text === undefined ? '' : text), ...(entry.order !== undefined ? { order: entry.order } : {}) })
      }
      return {
        sections: complete ? [complete] : sections,
        contexts,
        tools: visibleDefs(scope).map((definition) => ({ name: definition.name, description: definition.description, parameters: definition.parameters })),
        variables: { model: options.modelSelection && options.modelSelection.model ? options.modelSelection.model : 'm1' },
      }
    },
  }
  const scopedSystemPrompt = (agent) => ({
    layers,
    section(shadow) {
      return addSection(agent, shadow)
    },
    context(entry) {
      return addContext(agent, entry)
    },
  })

const toolsService = {
  layers,
  getAll(scope) {
    if (scope === undefined) return [runCode, toolDef('global_tool')]
    return visibleDefs(scope)
  },
  selectBaseRoot(scope) {
    if (!isPtcScope(scope)) throw new Error('no selected root')
    const pins = new WeakMap()
    const bindingsFor = () => {
      const chain = layers.chainLayers(scope)
      const own = layers.peek(scope)
      const inherited = new Map()
      const collect = (layer) => {
        if (!layer) return
        for (const [name, definition] of layer.candidates(scope)) inherited.set(name, definition)
      }
      collect(layers.global)
      for (const layer of chain) if (layer !== own) collect(layer)
      for (const name of [...inherited.keys()]) {
        if (!chain.every((layer) => typeof layer.admits !== 'function' || layer.admits(name))) inherited.delete(name)
      }
      if (own) {
        for (const [name, definition] of own.candidates(scope)) inherited.set(name, definition)
      }
      inherited.delete('run_code')
      return [...inherited.values()]
    }
    return {
      declaredBy(toolStep) {
        return isObjectForTest(toolStep) && Array.isArray(toolStep.declarations)
          && toolStep.declarations.some((definition) => definition && definition.name === 'run_code')
      },
      bindings(_scope, toolStep) {
        if (!isObjectForTest(toolStep)) return bindingsFor()
        if (!pins.has(toolStep)) pins.set(toolStep, bindingsFor())
        return pins.get(toolStep)
      },
    }
  },
}
  const scopedTools = (agent) => ({
    layers,
    getAll(scope) { return toolsService.getAll(scope || agent) },
    restrict(filter) {
      const layer = layers.ensure(agent)
      const compiled = {
        ...(filter && filter.allow !== undefined ? { allow: new Set(filter.allow) } : {}),
        ...(filter && filter.deny !== undefined ? { deny: new Set(filter.deny) } : {}),
      }
      layer.restrictions.push(compiled)
      return () => {
        const at = layer.restrictions.indexOf(compiled)
        if (at >= 0) layer.restrictions.splice(at, 1)
      }
    },
    guard(guard) {
      const layer = layers.ensure(agent)
      layer.guards.push(guard)
      return () => {
        const at = layer.guards.indexOf(guard)
        if (at >= 0) layer.guards.splice(at, 1)
      }
    },
  })
  const checkGuard = (agent, name) => {
    const layersToCheck = [layers.global, ...layers.chainLayers(agent)]
    for (const layer of layersToCheck) {
      for (const guard of layer.guards || []) {
        const denial = guard({ name, agent })
        if (denial !== undefined) return denial
      }
    }
    return undefined
  }

  const baseSkills = (presetId) => {
    if (presetId === 'chat') return hostPresets.chat.skills.map((skill) => ({ ...skill }))
    if (presetId === 'standard') return hostPresets.standard.skills.map((skill) => ({ ...skill }))
    return []
  }
  const scopedSkills = (agent) => ({
    register(skill) {
      if (!(agent.__skillShadows instanceof Map)) agent.__skillShadows = new Map()
      agent.__skillShadows.set(skill.name, { ...skill })
      return () => { agent.__skillShadows.delete(skill.name) }
    },
    async list() {
      const list = baseSkills(agent.presetId)
      for (const shadow of agent.__skillShadows ? agent.__skillShadows.values() : []) list.push(shadow)
      return list
    },
  })
  const globalSkills = {
    async list(options = {}) {
      const scope = options.scope
      if (scope === undefined) return []
      if (keyToPresetId.has(scope)) return baseSkills(keyToPresetId.get(scope))
      if (isObjectForTest(scope) && typeof scope.session === 'object') return scopedSkills(scope).list()
      return []
    },
    register() { return () => {} },
  }

  const agentPresets = {
    async compositionInventory() {
      return Object.keys(hostPresets).map((id) => ({ id, rows: [] }))
    },
    async list() {
      return Object.keys(hostPresets).map((id) => ({ id }))
    },
    async acquireScope(id) {
      return { key: presetKeys[id], [Symbol.asyncDispose]: async () => {} }
    },
    composedPreset(agentCtx) {
      for (const candidate of directAgents.values()) if (candidate && candidate.ctx === agentCtx) return candidate.presetId
      return null
    },
    presetForSession(session) {
      return sessionPresets.get(session.id) || null
    },
  }
  const addAgent = (agent) => {
    agent.__directAgent = true
    agent.handlers = new Map()
    agent.ctx = {
      get(name) {
        if (name === 'tools') return scopedTools(agent)
        if (name === 'systemPrompt') return scopedSystemPrompt(agent)
        if (name === 'skills') return scopedSkills(agent)
        return undefined
      },
      on(event, fn, options) {
        const list = agent.handlers.get(event) || []
        list.push(fn)
        agent.handlers.set(event, list)
        return () => {}
      },
      effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
      inject() { return { dispose: async () => {} } },
    }
    directAgents.set(agent.session.id, agent)
    directSessions.set(agent.session.id, agent.session)
    scopeParents.set(agent, presetKeys[agent.presetId || 'standard'])
    sessionPresets.set(agent.session.id, agent.presetId || 'standard')
  }
  const makeSession = (id) => ({
    id,
    header: { id },
    surface: { nodes: [] },
    inheritedEventCount: 0,
    eventAt: () => undefined,
    snapshotEvents: () => [],
    requestHeader: () => null,
  })
  const makeAgent = (id, presetId, selection = { provider: 'cpa', model: 'm1' }) => {
    const agent = {
      id,
      session: makeSession(id),
      presetId,
      selection: { ...selection },
      model: { current: () => ({ ...agent.selection }) },
    }
    addAgent(agent)
    return agent
  }
  const ownerPresetOf = (scope) => {
    let cursor = scope
    const seen = new Set()
    while (cursor !== undefined && !seen.has(cursor)) {
      seen.add(cursor)
      if (keyToPresetId.has(cursor)) return keyToPresetId.get(cursor)
      cursor = scopeParents.get(cursor)
    }
    return null
  }
  const effectivePersona = (agent) => {
    const definition = effectiveSections(agent).get('deployment:persona-prefix')
    if (!definition) return null
    const text = typeof definition.text === 'function' ? definition.text({ scope: agent, agent }) : definition.text
    return { text: String(text || ''), complete: definition.complete === true, interpolate: definition.interpolate }
  }
  const hostAssembly = async (agent, toolStep) => systemPrompt.assemble({ scope: agent, toolStep, modelSelection: agent.selection })

  const directCtx = {
    on(event, fn) {
      const list = directHandlers.get(event) || []
      list.push(fn)
      directHandlers.set(event, list)
      return () => {}
    },
    get(name) {
      if (name === 'skills') return globalSkills
      if (name === 'agentPresets') return agentPresets
      if (name === 'agents') return { get: (id) => directAgents.get(id), list: () => [...directAgents.values()] }
      if (name === 'sessions') return { get: (id) => directSessions.get(id), list: () => [...directSessions.values()] }
      if (name === 'workspaceRegistry') return { list: () => [], resolveByPath: async () => undefined }
      if (name === 'sessionProjections') return { getProjections: () => ({ values: { modelSelection: { next: null, lastUsed: null } } }) }
      return undefined
    },
    systemPrompt,
    tools: toolsService,
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    inject(deps, callback) {
      callback({
        tools: toolsService,
        skills: globalSkills,
        connection: {
          rpc: {
            handle(channel, handler) {
              if (!deps.includes('webServer')) throw new Error('connection: RPC channels require a WebServer')
              directRpc = { channel, handler }
              return () => Promise.resolve()
            },
          },
        },
        effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
      })
      return { dispose: async () => {} }
    },
  }
  const call = async (method, payload) => {
    if (directRpc === null) throw new Error('direct host RPC not registered')
    return directRpc.handler(method, payload, new AbortController().signal, { principal: { kind: 'owner' } })
  }
  const created = async (agent) => {
    for (const fn of directHandlers.get('agent/created') || []) await fn({ agent, source: 'create' })
  }
  const selectModel = (agent, selection) => {
    agent.selection = { ...selection }
    const event = { type: 'model/selection', data: { ...selection } }
    for (const fn of agent.handlers.get('session/event') || []) fn(agent.session, event)
  }
  const switchHostPreset = (agent, id) => {
    scopeParents.set(agent, presetKeys[id])
    agent.presetId = id
    sessionPresets.set(agent.session.id, id)
    const event = { type: 'agent-preset/selected', data: { agentPreset: id } }
    for (const fn of agent.handlers.get('session/event') || []) fn(agent.session, event)
  }
  const captureToolStep = (agent) => {
    if (isPtcScope(agent)) return { declarations: [runCode] }
    return { declarations: visibleDefs(agent).map((definition) => ({ name: definition.name, description: definition.description, parameters: definition.parameters })) }
  }
  const waterfall = async (agent, toolStep, messages = []) => {
    const assembly = await hostAssembly(agent, toolStep)
    const context = {
      agent,
      scope: agent,
      modelSelection: { ...agent.selection },
      toolStep,
      session: agent.session,
    }
    const fn = (directHandlers.get('system-prompt/assemble') || [])[0]
    const applied = await fn(assembly, context, async () => assembly)
    const pre = (agent.handlers.get('agent/pre-step') || [])[0]
    if (pre) {
      const claimed = messages.length > 0 ? messages : [{ id: 'm-' + Math.random(), role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] }]
      const decision = await pre({ step: 1, messages: claimed, modelSelection: { ...agent.selection } }, async () => ({ kind: 'enter', messages: claimed }))
      if (!decision || decision.kind !== 'reject') {
        for (const fn of agent.handlers.get('session/event') || []) fn(agent.session, { type: 'step/start', data: { turn: 1, step: 1 } })
      }
    }
    return applied
  }
  return {
    ctx: directCtx, call, handlers: directHandlers, layers, addSection, addContext,
    makeAgent, created, selectModel, switchHostPreset, captureToolStep, waterfall,
    effectivePersona, checkGuard, scopeParents, presetKeys, systemPrompt, toolsService,
  }
}

const directProfile = (id, patch) => ({
  id, label: id, description: '',
  sections: { mode: 'all', names: [], replace: {} },
  contexts: { mode: 'all', names: [], replace: {} },
  skills: { mode: 'all', names: [], replace: {} },
  tools: { mode: 'all', names: [], replace: {} },
  messages: { mode: 'all', names: [], replace: {} },
  prompt: { prefix: '', suffix: '' },
  ...patch,
})
const directHost = makeDirectHostCtx()
apply(directHost.ctx)
const directApplied = await directHost.call('apply', {
  format: 'unified',
  bindingsBaseRev: await bindingsRevFrom(directHost.call),
  profiles: [
    directProfile('direct-default'),
    directProfile('direct-next', {
      tools: { mode: 'except', names: ['run_code', 'route_tool'], replace: {} },
      prompt: { prefix: 'New persona', suffix: '' },
    }),
    directProfile('direct-custom', {
      sections: { mode: 'all', names: [], replace: { 'deployment:persona-prefix': 'Custom persona' } },
      tools: { mode: 'except', names: ['standard_tool'], replace: {} },
      prompt: { prefix: 'Custom persona', suffix: '' },
    }),
    directProfile('direct-own-deny', {
      tools: { mode: 'except', names: ['route_tool', 'agent_tool'], replace: {} },
    }),
    directProfile('direct-empty', {}),
    directProfile('direct-ptc-deny', {
      tools: { mode: 'except', names: ['sdk_example', 'own_sdk'], replace: {} },
    }),
    directProfile('direct-context-deny', {
      contexts: { mode: 'except', names: ['harness:source'], replace: {} },
    }),
  ],
  bindings: [
    { id: 'dm1', workspace: '', model: 'm1', profile: 'direct-default' },
    { id: 'dm2', workspace: '', model: 'm2', profile: 'direct-next' },
  ],
})
if (!directApplied.ok) throw new Error('direct fixture apply failed: ' + JSON.stringify(directApplied.error))

// P1-1: the very next capture after a model switch uses the new tool set and complete shadow.
const switchAgent = directHost.makeAgent('direct-switch', 'chat', { provider: 'cpa', model: 'm1' })
await directHost.created(switchAgent)
const beforeSwitchStep = directHost.captureToolStep(switchAgent)
if (!beforeSwitchStep.declarations.some((item) => item.name === 'route_tool')) throw new Error('direct fixture lost route_tool before switch')
await directHost.waterfall(switchAgent, beforeSwitchStep)
directHost.selectModel(switchAgent, { provider: 'cpa', model: 'm2' })
const immediateStep = directHost.captureToolStep(switchAgent)
if (immediateStep.declarations.some((item) => item.name === 'route_tool')) {
  throw new Error('model switch did not remove the denied tool before the next capture: ' + JSON.stringify(immediateStep.declarations))
}
const immediatePersona = directHost.effectivePersona(switchAgent)
if (!immediatePersona || immediatePersona.text !== 'New persona' || immediatePersona.complete !== true) {
  throw new Error('model switch did not install the complete shadow before the next assembly: ' + JSON.stringify(immediatePersona))
}
await directHost.waterfall(switchAgent, immediateStep)
const switchState = await directHost.call('state', { session: 'direct-switch' })
const switchCapture = switchState.value.capture
if (!switchCapture || switchCapture.profileId !== 'direct-next') throw new Error('model switch first-step capture profile wrong: ' + JSON.stringify(switchCapture && switchCapture.profileId))
const switchRoute = switchCapture.tools.find((row) => row.name === 'route_tool')
if (!switchRoute || switchRoute.on !== false || switchRoute.blocked !== true) {
  throw new Error('model switch first-step tool capture wrong: ' + JSON.stringify(switchRoute))
}
const switchPersona = switchCapture.sections.find((row) => row.name === 'deployment:persona-prefix')
if (!switchPersona || switchPersona.preview !== 'New persona' || switchPersona.on !== true) {
  throw new Error('model switch first-step persona capture wrong: ' + JSON.stringify(switchPersona))
}
console.log('DIRECT MODEL SWITCH OK', JSON.stringify({ tools: immediateStep.declarations.map((item) => item.name), persona: immediatePersona }))

// P1-2: host preset switch rebuilds complete shadows and the scoped tool/context snapshots.
const presetAgent = directHost.makeAgent('direct-preset', 'chat')
await directHost.created(presetAgent)
const customPinned = await directHost.call('set-session', { session: 'direct-preset', profile: 'direct-custom' })
if (!customPinned.ok) throw new Error('direct preset pin failed: ' + JSON.stringify(customPinned.error))
// Re-apply after the manual pin: the attach resolve happened before set-session.
const customProfileSaved = await directHost.call('save-profile', { profile: directProfile('direct-custom', {
  sections: { mode: 'all', names: [], replace: { 'deployment:persona-prefix': 'Custom persona' } },
  tools: { mode: 'except', names: ['standard_tool'], replace: {} },
  prompt: { prefix: 'Custom persona', suffix: '' },
}) })
if (!customProfileSaved.ok) throw new Error('direct profile save failed: ' + JSON.stringify(customProfileSaved.error))
const presetPinAgain = await directHost.call('set-session', { session: 'direct-preset', profile: 'direct-custom' })
if (!presetPinAgain.ok) throw new Error('direct preset re-pin failed: ' + JSON.stringify(presetPinAgain.error))
const chatPersona = directHost.effectivePersona(presetAgent)
if (!chatPersona || chatPersona.text !== 'Custom persona' || chatPersona.complete !== true) {
  throw new Error('Chat custom complete shadow not installed: ' + JSON.stringify(chatPersona))
}
directHost.switchHostPreset(presetAgent, 'standard')
const standardSections = await directHost.systemPrompt.assemble({ scope: presetAgent, modelSelection: presetAgent.selection })
if (standardSections.sections.some((section) => section.name === 'deployment:persona-prefix' && section.complete === true)) {
  throw new Error('chat complete shadow leaked into Standard: ' + JSON.stringify(standardSections.sections))
}
if (!standardSections.sections.some((section) => section.name === 'tool:standard')) {
  throw new Error('Standard sections missing after Chat -> Standard: ' + JSON.stringify(standardSections.sections))
}
const standardPersona = standardSections.sections.find((section) => section.name === 'deployment:persona-prefix')
if (!standardPersona || standardPersona.text !== 'Standard persona') {
  throw new Error('Standard persona missing after Chat -> Standard: ' + JSON.stringify(standardSections.sections))
}
const standardStep = directHost.captureToolStep(presetAgent)
await directHost.waterfall(presetAgent, standardStep)
const standardState = await directHost.call('state', { session: 'direct-preset' })
const standardDenied = standardState.value.capture.tools.find((row) => row.name === 'standard_tool')
if (!standardDenied || standardDenied.blocked !== true || standardDenied.on !== false) {
  throw new Error('host preset switch did not refresh/restrict the new preset tool: ' + JSON.stringify(standardDenied))
}
directHost.switchHostPreset(presetAgent, 'chat')
const chatAgain = directHost.effectivePersona(presetAgent)
if (!chatAgain || chatAgain.text !== 'Custom persona' || chatAgain.complete !== true) {
  throw new Error('Standard -> Chat did not install the custom complete shadow immediately: ' + JSON.stringify(chatAgain))
}
const chatAgainSections = await directHost.systemPrompt.assemble({ scope: presetAgent, modelSelection: presetAgent.selection })
if (chatAgainSections.sections.length !== 1 || chatAgainSections.sections[0].name !== 'deployment:persona-prefix') {
  throw new Error('chat complete shadow did not become the sole section: ' + JSON.stringify(chatAgainSections.sections))
}
console.log('DIRECT HOST PRESET SWITCH OK')

// P1-3: own-scope tools bypass restrict; capture reports inactive toggle and a guard blocks execution.
const ownAgent = directHost.makeAgent('direct-own', 'chat')
directHost.layers.ensure(ownAgent).tools.set('agent_tool', { name: 'agent_tool', description: 'agent tool', parameters: { type: 'object' } })
await directHost.created(ownAgent)
const ownPin = await directHost.call('set-session', { session: 'direct-own', profile: 'direct-own-deny' })
if (!ownPin.ok) throw new Error('direct own pin failed: ' + JSON.stringify(ownPin.error))
const ownStep = directHost.captureToolStep(ownAgent)
if (!ownStep.declarations.some((item) => item.name === 'agent_tool')) {
  throw new Error('own-scope tool was removed from declarations before capture: ' + JSON.stringify(ownStep.declarations))
}
if (ownStep.declarations.some((item) => item.name === 'route_tool')) {
  throw new Error('inherited denied tool was not removed by restrict: ' + JSON.stringify(ownStep.declarations))
}
const ownGuard = directHost.checkGuard(ownAgent, 'agent_tool')
if (!ownGuard) throw new Error('own-scope denied tool has no guard')
await directHost.waterfall(ownAgent, ownStep)
const ownState = await directHost.call('state', { session: 'direct-own' })
const ownRow = ownState.value.capture.tools.find((row) => row.name === 'agent_tool')
if (!ownRow || ownRow.ineffective !== true || ownRow.on !== true || ownRow.blocked !== false || ownRow.sent !== true) {
  throw new Error('own-scope tool did not report inactive restriction: ' + JSON.stringify(ownRow))
}
const routeRow = ownState.value.capture.tools.find((row) => row.name === 'route_tool')
if (!routeRow || routeRow.blocked !== true || routeRow.on !== false) {
  throw new Error('inherited restricted tool state wrong: ' + JSON.stringify(routeRow))
}
console.log('DIRECT TOOL RESTRICTION VERIFICATION OK')

// P2-1: empty step declarations are an empty admitted set, not unknown.
const emptyAgent = directHost.makeAgent('direct-empty', 'chat')
await directHost.created(emptyAgent)
const emptyPin = await directHost.call('set-session', { session: 'direct-empty', profile: 'direct-empty' })
if (!emptyPin.ok) throw new Error('direct empty pin failed: ' + JSON.stringify(emptyPin.error))
await directHost.waterfall(emptyAgent, { declarations: [] })
const emptyState = await directHost.call('state', { session: 'direct-empty' })
const emptyRow = emptyState.value.capture.tools.find((row) => row.name === 'global_tool')
if (!emptyRow || emptyRow.on !== false || emptyRow.present !== true || emptyRow.blocked !== false) {
  throw new Error('empty declarations were treated as unknown: ' + JSON.stringify(emptyRow))
}
console.log('DIRECT EMPTY ADMISSION OK')

// P2-2: PTC root sent schema vs SDK binding vs denied binding.
const ptcAgent = directHost.makeAgent('direct-ptc', 'ptc')
directHost.layers.ensure(ptcAgent).tools.set('own_sdk', { name: 'own_sdk', description: 'own sdk', parameters: { type: 'object' } })
await directHost.created(ptcAgent)
const ptcPin = await directHost.call('set-session', { session: 'direct-ptc', profile: 'direct-ptc-deny' })
if (!ptcPin.ok) throw new Error('direct ptc pin failed: ' + JSON.stringify(ptcPin.error))
const ptcStep = directHost.captureToolStep(ptcAgent)
if (ptcStep.declarations.length !== 1 || ptcStep.declarations[0].name !== 'run_code') {
  throw new Error('PTC root declarations wrong: ' + JSON.stringify(ptcStep.declarations))
}
await directHost.waterfall(ptcAgent, ptcStep)
const ptcState = await directHost.call('state', { session: 'direct-ptc' })
const ptcCapture = ptcState.value.capture
if (ptcCapture.ptc !== true) throw new Error('direct ptc capture not marked PTC')
const ptcRun = ptcCapture.tools.find((row) => row.name === 'run_code')
if (!ptcRun || ptcRun.sent !== true || ptcRun.sdk !== false || ptcRun.on !== true) {
  throw new Error('PTC run_code direct schema wrong: ' + JSON.stringify(ptcRun))
}
const ptcSdk = ptcCapture.tools.find((row) => row.name === 'shared_tool')
if (!ptcSdk || ptcSdk.sent !== false || ptcSdk.sdk !== true || ptcSdk.on !== true) {
  throw new Error('PTC SDK binding not marked inside SDK: ' + JSON.stringify(ptcSdk))
}
const ptcDenied = ptcCapture.tools.find((row) => row.name === 'sdk_example')
if (!ptcDenied || ptcDenied.blocked !== true || ptcDenied.on !== false || ptcDenied.sdk !== false) {
  throw new Error('PTC inherited denied binding wrong: ' + JSON.stringify(ptcDenied))
}
const ptcOwn = ptcCapture.tools.find((row) => row.name === 'own_sdk')
if (!ptcOwn || ptcOwn.ineffective !== true || ptcOwn.sdk !== true || ptcOwn.on !== true || ptcOwn.sent !== false) {
  throw new Error('PTC own-scope denied binding wrong: ' + JSON.stringify(ptcOwn))
}
if (!directHost.checkGuard(ptcAgent, 'own_sdk')) throw new Error('PTC own-scope denied binding has no guard')
console.log('DIRECT PTC STATE OK')

// P2-4: a manual pin keeps its profile but refreshes model-derived complete text.
const manualProfileSaved = await directHost.call('save-profile', {
  profile: directProfile('direct-manual', {
    contexts: { mode: 'all', names: [], replace: { 'working-directory:current': 'cwd {{model}}' } },
    prompt: { prefix: 'Manual {{model}}', suffix: '' },
  }),
})
if (!manualProfileSaved.ok) throw new Error('manual model profile save failed: ' + JSON.stringify(manualProfileSaved.error))
const manualAgent = directHost.makeAgent('direct-manual', 'chat', { provider: 'cpa', model: 'm1' })
await directHost.created(manualAgent)
const manualPin = await directHost.call('set-session', { session: 'direct-manual', profile: 'direct-manual', view: 'chip' })
if (!manualPin.ok) throw new Error('manual model pin failed: ' + JSON.stringify(manualPin.error))
const manualBefore = directHost.effectivePersona(manualAgent)
if (!manualBefore || manualBefore.text !== 'Manual m1' || manualBefore.complete !== true) {
  throw new Error('manual complete persona before model switch wrong: ' + JSON.stringify(manualBefore))
}
const manualContextBefore = (await directHost.systemPrompt.assemble({ scope: manualAgent, modelSelection: manualAgent.selection })).contexts.find((entry) => entry.name === 'working-directory:current')
if (!manualContextBefore || manualContextBefore.text !== 'cwd m1') {
  throw new Error('manual context shadow before model switch wrong: ' + JSON.stringify(manualContextBefore))
}
directHost.selectModel(manualAgent, { provider: 'cpa', model: 'm2' })
const manualAfter = directHost.effectivePersona(manualAgent)
if (!manualAfter || manualAfter.text !== 'Manual m2' || manualAfter.complete !== true) {
  throw new Error('manual model switch did not refresh complete persona before the next assembly: ' + JSON.stringify(manualAfter))
}
const manualContextAfter = (await directHost.systemPrompt.assemble({ scope: manualAgent, modelSelection: manualAgent.selection })).contexts.find((entry) => entry.name === 'working-directory:current')
if (!manualContextAfter || manualContextAfter.text !== 'cwd m2') {
  throw new Error('manual model switch did not refresh context shadow: ' + JSON.stringify(manualContextAfter))
}
console.log('DIRECT MANUAL MODEL SWITCH OK', JSON.stringify(manualAfter))

// P2-5: complete-section rewrites protect unknown variables too.
const completeRewriteSaved = await directHost.call('save-profile', {
  profile: directProfile('direct-complete-rewrite', {
    sections: { mode: 'all', names: [], replace: { 'deployment:persona-prefix': 'Rewrite {{missing}} {{model}}' } },
  }),
})
if (!completeRewriteSaved.ok) throw new Error('complete rewrite profile save failed: ' + JSON.stringify(completeRewriteSaved.error))
const rewriteAgent = directHost.makeAgent('direct-complete-rewrite', 'chat', { provider: 'cpa', model: 'm2' })
await directHost.created(rewriteAgent)
const rewritePin = await directHost.call('set-session', { session: 'direct-complete-rewrite', profile: 'direct-complete-rewrite', view: 'chip' })
if (!rewritePin.ok) throw new Error('complete rewrite pin failed: ' + JSON.stringify(rewritePin.error))
const completeRewritePersona = directHost.effectivePersona(rewriteAgent)
if (!completeRewritePersona || completeRewritePersona.text !== 'Rewrite {{missing}} m2' || completeRewritePersona.interpolate !== false) {
  throw new Error('complete rewrite did not protect unknown variables: ' + JSON.stringify(completeRewritePersona))
}
console.log('DIRECT COMPLETE REWRITE OK')

// P2-6: PTC capture snapshots the SDK bindings at step time.
const ptcSnapDeny = directProfile('direct-ptc-snap-deny', {
  tools: { mode: 'except', names: ['shared_tool'], replace: {} },
})
const ptcSnapDenySaved = await directHost.call('save-profile', { profile: ptcSnapDeny })
if (!ptcSnapDenySaved.ok) throw new Error('ptc snapshot profile save failed: ' + JSON.stringify(ptcSnapDenySaved.error))
const ptcSnapAgent = directHost.makeAgent('direct-ptc-snapshot', 'ptc', { provider: 'cpa', model: 'm1' })
await directHost.created(ptcSnapAgent)
const ptcSnapPin = await directHost.call('set-session', { session: 'direct-ptc-snapshot', profile: 'direct-ptc-deny', view: 'chip' })
if (!ptcSnapPin.ok) throw new Error('ptc snapshot initial pin failed: ' + JSON.stringify(ptcSnapPin.error))
await directHost.waterfall(ptcSnapAgent, directHost.captureToolStep(ptcSnapAgent))
const ptcSnapSwitch = await directHost.call('set-session', { session: 'direct-ptc-snapshot', profile: 'direct-ptc-snap-deny', view: 'chip' })
if (!ptcSnapSwitch.ok) throw new Error('ptc snapshot switch failed: ' + JSON.stringify(ptcSnapSwitch.error))
const ptcSnapState = await directHost.call('state', { session: 'direct-ptc-snapshot' })
const ptcSnapCapture = ptcSnapState.value.capture
const ptcSnapShared = ptcSnapCapture && ptcSnapCapture.tools.find((row) => row.name === 'shared_tool')
if (!ptcSnapCapture || ptcSnapCapture.ptc !== true || !ptcSnapShared || ptcSnapShared.sdk !== true || ptcSnapShared.on !== true || ptcSnapShared.blocked !== false) {
  throw new Error('PTC capture followed the viewing-time tool state: ' + JSON.stringify(ptcSnapShared))
}
console.log('DIRECT PTC SNAPSHOT OK', JSON.stringify(ptcSnapShared))

// P2-6b: a PTC SDK binding registered for one step and gone before the lazy
// capture build still appears with its step-time definition.
const ephemeralAgent = directHost.makeAgent('direct-ptc-ephemeral', 'ptc', { provider: 'cpa', model: 'm1' })
await directHost.created(ephemeralAgent)
const ephemeralPin = await directHost.call('set-session', { session: 'direct-ptc-ephemeral', profile: 'direct-ptc-deny', view: 'chip' })
if (!ephemeralPin.ok) throw new Error('ephemeral ptc pin failed: ' + JSON.stringify(ephemeralPin.error))
const ephemeralTool = { name: 'ephemeral_sdk', description: 'ephemeral sdk tool', parameters: { type: 'object' } }
directHost.layers.ensure(ephemeralAgent).tools.set('ephemeral_sdk', ephemeralTool)
await directHost.waterfall(ephemeralAgent, directHost.captureToolStep(ephemeralAgent))
directHost.layers.ensure(ephemeralAgent).tools.delete('ephemeral_sdk')
directHost.layers.ensure(ephemeralAgent).tools.set('ephemeral_sdk', { name: 'ephemeral_sdk', description: 'replacement sdk tool', parameters: { type: 'object' } })
const ephemeralState = await directHost.call('state', { session: 'direct-ptc-ephemeral' })
const ephemeralRow = ephemeralState.value.capture && ephemeralState.value.capture.tools.find((row) => row.name === 'ephemeral_sdk')
if (!ephemeralRow || ephemeralRow.sdk !== true || ephemeralRow.on !== true || ephemeralRow.blocked !== false
  || !String(ephemeralRow.preview).includes('ephemeral sdk tool') || String(ephemeralRow.preview).includes('replacement')) {
  throw new Error('disappeared PTC SDK binding vanished from the step capture: ' + JSON.stringify(ephemeralRow))
}
console.log('DIRECT PTC EPHEMERAL SDK OK', JSON.stringify(ephemeralRow))

// P2-3: one session's persona/context shadow must not erase the global catalog originals.
const catalogAgent = directHost.makeAgent('direct-catalog', 'standard')
await directHost.created(catalogAgent)
const catalogPin = await directHost.call('set-session', { session: 'direct-catalog', profile: 'direct-context-deny' })
if (!catalogPin.ok) throw new Error('direct catalog pin failed: ' + JSON.stringify(catalogPin.error))
const personaBeforeScan = directHost.effectivePersona(catalogAgent)
if (!personaBeforeScan || personaBeforeScan.text !== 'Standard persona') {
  throw new Error('catalog agent persona before scan wrong: ' + JSON.stringify(personaBeforeScan))
}
const directScan = await directHost.call('rescan', {})
if (!directScan.ok) throw new Error('direct rescan failed: ' + JSON.stringify(directScan.error))
const scannedPersona = directScan.value.capture.sections.find((row) => row.name === 'deployment:persona-prefix')
if (!scannedPersona || !scannedPersona.preview || scannedPersona.preview.length === 0) {
  throw new Error('global catalog lost the original persona after a session shadow: ' + JSON.stringify(scannedPersona))
}
const scannedContext = directScan.value.capture.contexts.find((row) => row.name === 'harness:source')
if (!scannedContext || !scannedContext.preview || scannedContext.preview === '') {
  throw new Error('global catalog lost the original context after a session shadow: ' + JSON.stringify(scannedContext))
}
console.log('DIRECT CATALOG SHADOW ISOLATION OK', JSON.stringify({
  persona: scannedPersona.preview.slice(0, 30),
  context: scannedContext.preview.slice(0, 30),
}))

// --- Host state, persistence and RPC core regressions -----------------------
const previousCoreHome = process.env.DSH_HOME
const coreHome = testHome + '/state-core-home'
const coreFile = coreHome + '/storages/context-presets/state.json'
let coreHost = null
let loadHost = null
try {
  rmSync(coreHome, { recursive: true, force: true })
  mkdirSync(coreHome + '/storages/context-presets', { recursive: true })
  process.env.DSH_HOME = coreHome
  const coreProfile = (id, extra = {}) => ({
    id,
    label: id,
    sections: { mode: 'all', names: [], replace: {} },
    contexts: { mode: 'all', names: [], replace: {} },
    skills: { mode: 'all', names: [], replace: {} },
    tools: { mode: 'all', names: [], replace: {} },
    messages: { mode: 'all', names: [], replace: {} },
    prompt: { prefix: '', suffix: '' },
    ...extra,
  })
  coreHost = makeHostCtx()
  apply(coreHost.ctx)
  const saveCore = async (profile, extra = {}) => coreHost.call('save-profile', { profile, ...extra })
  const baseSave = await saveCore(coreProfile('core-base', { label: 'Base' }))
  if (!baseSave.ok) throw new Error('core fixture profile save failed: ' + JSON.stringify(baseSave.error))
  const otherSaved = await saveCore(coreProfile('core-other', { label: 'Other' }))
  if (!otherSaved.ok) throw new Error('core fixture other profile save failed: ' + JSON.stringify(otherSaved.error))

  // R1: binding writes accept arbitrary lengths, duplicate rows/ids and
  // prototype-like ids, generating unique ids and skipping malformed rows.
  const coreBaseBinding = { id: 'core-b1', workspace: '/core-ws', model: '', profile: 'core-base' }
  const initialBindings = await coreHost.call('apply', {
    format: 'unified',
    bindings: [coreBaseBinding],
  })
  if (!initialBindings.ok) throw new Error('binding fixture failed: ' + JSON.stringify(initialBindings.error))
  const tolerantRows = [
    { ...coreBaseBinding, id: 'cb-long-ws', workspace: 'w'.repeat(2001) },
    { ...coreBaseBinding, id: 'cb-long-model', workspace: '', model: 'm'.repeat(501) },
    { ...coreBaseBinding, id: 'cb-unknown', profile: 'no-such-profile' },
    { ...coreBaseBinding, id: 'cb-dup-1', workspace: '/dup-ws', model: 'dup-model' },
    { ...coreBaseBinding, id: 'cb-dup-2', workspace: '/dup-ws/', model: 'dup-model' },
    { ...coreBaseBinding, id: 'cb-same', model: 'one' },
    { ...coreBaseBinding, id: 'cb-same', model: 'two' },
    { ...coreBaseBinding, id: 42, model: 'num-id' },
    { ...coreBaseBinding, id: '   ', model: 'blank-id' },
    { ...coreBaseBinding, id: '__proto__', model: 'proto-id' },
    { id: 'cb-empty', workspace: '', model: '', profile: 'core-base' },
    'not-a-row',
    { ...coreBaseBinding, id: 'cb-ws-type', workspace: 42, model: 'ws-type' },
    { ...coreBaseBinding, id: 'cb-model-type', workspace: '', model: 42 },
    { ...coreBaseBinding, id: 'cb-model-type2', model: 'valid-model' },
  ]
  const tolerantApply = await coreHost.call('apply', { format: 'unified', bindings: tolerantRows })
  if (!tolerantApply.ok) throw new Error('tolerant binding apply failed: ' + JSON.stringify(tolerantApply.error))
  const tolerantBindings = tolerantApply.value.bindings
  if (tolerantBindings.length !== 11) throw new Error('tolerant binding count wrong: ' + tolerantBindings.length + ' ' + JSON.stringify(tolerantBindings))
  const longWsRow = tolerantBindings.find((row) => row.workspace.length === 2001)
  const longModelRow = tolerantBindings.find((row) => row.model.length === 501)
  if (!longWsRow || !longModelRow) throw new Error('long workspace/model was truncated')
  if (tolerantBindings.filter((row) => row.workspace === '/dup-ws' && row.model === 'dup-model').length !== 2) {
    throw new Error('duplicate workspace/model rows were dropped')
  }
  if (new Set(tolerantBindings.map((row) => row.id)).size !== tolerantBindings.length) throw new Error('duplicate binding ids were not made unique')
  if (!tolerantBindings.some((row) => row.id === '__proto__')) throw new Error('prototype-like binding id was rejected')
  const strictBindingDisk = JSON.parse(readFileSync(coreFile, 'utf8')).bindings
  if (strictBindingDisk.length !== 11) throw new Error('tolerant binding write did not reach disk')
  console.log('TOLERANT BINDING WRITE OK')

  // R2: create/update markers are ignored; apply always upserts named profiles.
  const applyCreate = await coreHost.call('apply', {
    profiles: [coreProfile('core-made', { label: 'Made' })],
    createIds: ['core-made'],
  })
  if (!applyCreate.ok) throw new Error('apply create failed: ' + JSON.stringify(applyCreate.error))
  const applyUpdate = await coreHost.call('apply', {
    profiles: [coreProfile('core-made', { label: 'Made v2' })],
    updateIds: ['core-made'],
  })
  if (!applyUpdate.ok) throw new Error('apply update failed: ' + JSON.stringify(applyUpdate.error))
  const updatedMade = (await coreHost.call('state', {})).value.profiles.find((entry) => entry.id === 'core-made')
  if (!updatedMade || updatedMade.label !== 'Made v2') throw new Error('apply upsert did not update the profile')
  if (!(await coreHost.call('delete-profile', { id: 'core-made' })).ok) throw new Error('apply fixture delete failed')
  const resurrect = await coreHost.call('apply', {
    profiles: [coreProfile('core-made', { label: 'Resurrected' })],
    updateIds: ['core-made'],
  })
  if (!resurrect.ok) throw new Error('stale draft was not allowed to recreate the profile: ' + JSON.stringify(resurrect))
  const afterResurrect = (await coreHost.call('state', {})).value
  if (!afterResurrect.profiles.some((entry) => entry.id === 'core-made')) throw new Error('resurrected profile missing')
  if (JSON.parse(readFileSync(coreFile, 'utf8')).profiles['core-made'].label !== 'Resurrected') throw new Error('resurrected profile did not reach disk')
  console.log('APPLY UPSERT OK')

  // R3: prototype-like profile and session names are plain keys on safe maps.
  for (const id of ['constructor', 'toString', '__proto__']) {
    const savedProto = await coreHost.call('save-profile', { profile: coreProfile(id, { label: 'Proto ' + id }) })
    if (!savedProto.ok) throw new Error('prototype-like profile id was rejected: ' + id + ' ' + JSON.stringify(savedProto.error))
  }
  const protoDefault = await coreHost.call('set-default', { id: 'constructor' })
  if (!protoDefault.ok || protoDefault.value.defaultProfile !== 'constructor') throw new Error('prototype-like default profile was rejected: ' + JSON.stringify(protoDefault))
  for (const sessionId of ['__proto__', 'constructor']) {
    const protoSession = await coreHost.call('set-session', { session: sessionId, profile: 'core-base' })
    if (!protoSession.ok) throw new Error('prototype-like session id was rejected: ' + sessionId + ' ' + JSON.stringify(protoSession.error))
  }
  const afterProto = (await coreHost.call('state', {})).value
  if (!afterProto.profiles.some((entry) => entry.id === 'constructor') || !afterProto.profiles.some((entry) => entry.id === 'toString')) {
    throw new Error('prototype-like profile missing from snapshot')
  }
  const protoDisk = JSON.parse(readFileSync(coreFile, 'utf8'))
  if (!protoDisk.sessions.__proto__ || !protoDisk.sessions.constructor) throw new Error('prototype-like session was not persisted')
  if (Object.prototype.evil !== undefined) throw new Error('prototype was polluted')
  await coreHost.call('set-default', { id: 'default' })
  console.log('PROTOTYPE KEY SUPPORT OK')

  // R4: long labels, long session ids and profile id "auto" are accepted.
  const longSessionId = 's'.repeat(201)
  const labelLimit = await saveCore(coreProfile('core-long-label', { label: 'L'.repeat(201) }))
  if (!labelLimit.ok) throw new Error('over-long profile label was rejected: ' + JSON.stringify(labelLimit))
  const longLabelProfile = (await coreHost.call('state', {})).value.profiles.find((entry) => entry.id === 'core-long-label')
  if (!longLabelProfile || longLabelProfile.label.length !== 201) throw new Error('long label was truncated')
  const autoProfile = await saveCore(coreProfile('auto', { label: 'Auto profile' }))
  if (!autoProfile.ok) throw new Error('profile id auto was rejected: ' + JSON.stringify(autoProfile))
  for (const [label, result] of [
    ['set-session long id', await coreHost.call('set-session', { session: longSessionId, profile: 'core-base' })],
    ['sync-selection long id', await coreHost.call('sync-selection', { session: longSessionId })],
    ['inherit-parent long id', await coreHost.call('inherit-session', { parent: longSessionId, child: 'core-ok-child' })],
    ['inherit child __proto__', await coreHost.call('inherit-session', { parent: 'core-ok-parent', child: '__proto__' })],
  ]) {
    if (!result.ok) throw new Error('long/prototype session id was rejected (' + label + '): ' + JSON.stringify(result.error))
  }
  console.log('LONG LABEL + SESSION ID OK')

  // R5: explicit parentId ordering and cycle protection in apply.
  const explicitChild = coreProfile('explicit-child', {
    label: 'Explicit child',
    parentId: 'explicit-parent',
    sections: { mode: 'all', names: [], replace: { 'tool:read': 'child read' } },
    own: { sections: ['tool:read'], contexts: [], skills: [], tools: [], messages: [] },
  })
  const explicitParent = coreProfile('explicit-parent', {
    label: 'Explicit parent',
    sections: { mode: 'except', names: ['tool:read'], replace: {} },
  })
  const explicitApplied = await coreHost.call('apply', {
    profiles: [explicitChild, explicitParent],
  })
  if (!explicitApplied.ok) throw new Error('explicit parentId apply failed: ' + JSON.stringify(explicitApplied.error))
  const explicitState = explicitApplied.value.profiles
  const explicitChildState = explicitState.find((entry) => entry.id === 'explicit-child')
  if (!explicitChildState || explicitChildState.parentId !== 'explicit-parent') {
    throw new Error('explicit parentId edge was lost: ' + JSON.stringify(explicitChildState && explicitChildState.parentId))
  }
  if (explicitChildState.own !== undefined || explicitChildState.sections.replace['tool:read'] !== 'child read') {
    throw new Error('explicit parentId child lost its independent config: ' + JSON.stringify(explicitChildState))
  }
  const cycleA = coreProfile('cycle-a', {
    label: 'Cycle A',
    parentId: 'cycle-b',
    own: { sections: [], contexts: [], skills: [], tools: [], messages: [] },
  })
  const cycleB = coreProfile('cycle-b', {
    label: 'Cycle B',
    parentId: 'cycle-a',
    own: { sections: [], contexts: [], skills: [], tools: [], messages: [] },
  })
  const cycleApply = await coreHost.call('apply', { profiles: [cycleA, cycleB], createIds: ['cycle-a', 'cycle-b'] })
  if (cycleApply.ok !== false || !/cycle/.test(cycleApply.error.message)) {
    throw new Error('cyclic apply was not rejected: ' + JSON.stringify(cycleApply))
  }
  const afterCycleApply = (await coreHost.call('state', {})).value
  if (afterCycleApply.profiles.some((entry) => entry.id === 'cycle-a' || entry.id === 'cycle-b')) {
    throw new Error('cyclic apply persisted a profile')
  }
  console.log('APPLY PARENT ORDER + CYCLE OK')

  // R6: inherit-session keeps an existing child choice and copies only a child
  // that has no pin yet.
  if (!(await coreHost.call('set-session', { session: 'core-parent-session', profile: 'core-base' })).ok) {
    throw new Error('inherit parent fixture failed')
  }
  if (!(await coreHost.call('set-session', { session: 'core-child-session', profile: 'core-other' })).ok) {
    throw new Error('inherit child fixture failed')
  }
  const inheritKeep = await coreHost.call('inherit-session', { parent: 'core-parent-session', child: 'core-child-session' })
  if (!inheritKeep.ok || inheritKeep.value.profile !== 'core-other') {
    throw new Error('inherit-session overwrote an existing child pin: ' + JSON.stringify(inheritKeep))
  }
  let coreDoc = JSON.parse(readFileSync(coreFile, 'utf8'))
  if (coreDoc.sessions['core-child-session']?.profile !== 'core-other' || coreDoc.sessions['core-child-session']?.mode !== 'manual') {
    throw new Error('inherit-session rewrote an existing child choice on disk')
  }
  const inheritFresh = await coreHost.call('inherit-session', { parent: 'core-parent-session', child: 'core-child-new' })
  if (!inheritFresh.ok || inheritFresh.value.profile !== 'core-base') {
    throw new Error('inherit-session did not copy a fresh child: ' + JSON.stringify(inheritFresh))
  }
  coreDoc = JSON.parse(readFileSync(coreFile, 'utf8'))
  if (coreDoc.sessions['core-child-new']?.profile !== 'core-base' || coreDoc.sessions['core-child-new']?.mode !== 'manual') {
    throw new Error('inherit-session fresh child pin was not persisted')
  }
  console.log('INHERIT SESSION NO OVERWRITE OK')

  // R7: persisted documents keep prototype-like keys, identity and long labels.
  loadHost = makeHostCtx()
  apply(loadHost.ctx)
  const rawLoaded = '{"version":6,"defaultProfile":"constructor",'
    + '"profiles":{"constructor":{"id":"constructor","label":"Bad"},'
    + '"__proto__":{"id":"__proto__","label":"Proto"},'
    + '"alpha":{"id":"beta","label":"' + 'L'.repeat(250) + '",'
    + '"sections":{"mode":"all","names":[],"replace":{"__proto__":"evil"}},'
    + '"contexts":{"mode":"all","names":[],"replace":{}},'
    + '"skills":{"mode":"all","names":[],"replace":{}},'
    + '"tools":{"mode":"all","names":[],"replace":{}},'
    + '"messages":{"mode":"all","names":[],"replace":{}},'
    + '"prompt":{"prefix":"","suffix":""}}},'
    + '"bindings":[{"id":"b-ok","workspace":"/loaded","model":"","profile":"constructor"}],'
    + '"sessions":{"__proto__":{"profile":"alpha","mode":"manual","at":1},'
    + '"constructor":{"profile":"alpha","mode":"manual","at":2},'
    + '"toString":{"profile":"alpha","mode":"manual","at":3},'
    + '"keep":{"profile":"alpha","mode":"manual","at":4},'
    + '"auto-session":{"profile":"auto","mode":"auto","at":5}}}'
  writeFileSync(coreFile, rawLoaded)
  const loaded = await loadHost.call('state', {})
  if (!loaded.ok) throw new Error('reserved-key state failed to load: ' + JSON.stringify(loaded.error))
  if (loaded.value.defaultProfile !== 'constructor') throw new Error('prototype-like defaultProfile was not kept: ' + loaded.value.defaultProfile)
  const loadedAlpha = loaded.value.profiles.find((entry) => entry.id === 'alpha')
  if (!loadedAlpha || loadedAlpha.id !== 'alpha') throw new Error('profile map key did not force profile.id: ' + JSON.stringify(loadedAlpha))
  if (loadedAlpha.label.length !== 250) throw new Error('long loaded label was truncated: ' + loadedAlpha.label.length)
  if (!Object.prototype.hasOwnProperty.call(loadedAlpha.sections.replace, '__proto__')
    || loadedAlpha.sections.replace['__proto__'] !== 'evil') throw new Error('prototype-like replace key was lost on load')
  for (const id of ['constructor', '__proto__']) {
    if (!loaded.value.profiles.some((entry) => entry.id === id)) throw new Error('prototype-like profile lost on load: ' + id)
  }
  if (loaded.value.bindings.length !== 1 || loaded.value.bindings[0].profile !== 'constructor') {
    throw new Error('binding to a prototype-like profile was dropped: ' + JSON.stringify(loaded.value.bindings))
  }
  const protoReplace = JSON.parse('{"__proto__":"evil"}')
  const strictReplace = await loadHost.call('save-profile', {
    profile: coreProfile('core-bad-replace', { sections: { mode: 'all', names: [], replace: protoReplace } }),
  })
  if (!strictReplace.ok) throw new Error('prototype-like replace key was rejected on write: ' + JSON.stringify(strictReplace))
  const savedBadReplace = (await loadHost.call('state', {})).value.profiles.find((entry) => entry.id === 'core-bad-replace')
  if (!savedBadReplace || !Object.prototype.hasOwnProperty.call(savedBadReplace.sections.replace, '__proto__')) {
    throw new Error('prototype-like replace key was not stored')
  }
  const afterLoadSave = await loadHost.call('save-profile', { profile: coreProfile('core-after-load', { label: 'After load' }) })
  if (!afterLoadSave.ok) throw new Error('post-load save failed: ' + JSON.stringify(afterLoadSave.error))
  const loadedDisk = JSON.parse(readFileSync(coreFile, 'utf8'))
  if (loadedDisk.defaultProfile !== 'constructor' || loadedDisk.profiles.alpha.id !== 'alpha' || loadedDisk.profiles.alpha.label.length !== 250) {
    throw new Error('identity/label was not persisted')
  }
  for (const id of ['constructor', '__proto__']) {
    if (!Object.keys(loadedDisk.profiles).includes(id)) throw new Error('prototype-like profile was not persisted: ' + id)
  }
  for (const id of ['constructor', 'toString', '__proto__']) {
    if (!Object.keys(loadedDisk.sessions).includes(id)) throw new Error('prototype-like session was not persisted: ' + id)
  }
  if (!loadedDisk.sessions.keep || loadedDisk.sessions.keep.profile !== 'alpha'
    || !loadedDisk.sessions['auto-session'] || loadedDisk.sessions['auto-session'].profile !== 'auto') {
    throw new Error('valid sessions were lost')
  }
  console.log('STATE FREE KEYS + IDENTITY OK')

  // R8: cyclic persisted parentId edges are broken on load.
  const cycleStateRaw = JSON.stringify({
    version: 6,
    defaultProfile: 'cyc-a',
    profiles: {
      'cyc-a': { id: 'cyc-a', label: 'Cyc A', parentId: 'cyc-b', sections: { mode: 'all' }, contexts: { mode: 'all' }, skills: { mode: 'all' }, tools: { mode: 'all' }, messages: { mode: 'all' }, prompt: { prefix: '', suffix: '' } },
      'cyc-b': { id: 'cyc-b', label: 'Cyc B', parentId: 'cyc-a', sections: { mode: 'all' }, contexts: { mode: 'all' }, skills: { mode: 'all' }, tools: { mode: 'all' }, messages: { mode: 'all' }, prompt: { prefix: '', suffix: '' } },
    },
    bindings: [],
    sessions: {},
  })
  writeFileSync(coreFile, cycleStateRaw)
  const cycleRead = await loadHost.call('state', {})
  if (!cycleRead.ok) throw new Error('cyclic state failed to load: ' + JSON.stringify(cycleRead.error))
  const cycleProfiles = cycleRead.value.profiles
  const cycA = cycleProfiles.find((entry) => entry.id === 'cyc-a')
  const cycB = cycleProfiles.find((entry) => entry.id === 'cyc-b')
  if (!cycA || !cycB || (cycA.parentId !== null && cycB.parentId !== null)) {
    throw new Error('cyclic parent edges survived loading: ' + JSON.stringify([cycA && cycA.parentId, cycB && cycB.parentId]))
  }
  const cyclePersist = await loadHost.call('save-profile', { profile: coreProfile('core-cycle-after', { label: 'After cycle' }) })
  if (!cyclePersist.ok) throw new Error('save after cyclic load failed: ' + JSON.stringify(cyclePersist.error))
  const cycleDisk = JSON.parse(readFileSync(coreFile, 'utf8'))
  if (cycleDisk.profiles['cyc-a'].parentId !== null && cycleDisk.profiles['cyc-b'].parentId !== null) {
    throw new Error('cyclic parent edges were persisted')
  }
  console.log('STATE CYCLE LOAD GUARD OK')

  // R9: the refresh stamp detects a same-size, same-mtime rewrite through
  // ctime/inode so a changed file is never skipped as unchanged.
  const stampState = {
    version: 6,
    defaultProfile: 'stamp-profile',
    profiles: {
      'stamp-profile': {
        id: 'stamp-profile', label: 'AAAA',
        sections: { mode: 'all', names: [], replace: {} },
        contexts: { mode: 'all', names: [], replace: {} },
        skills: { mode: 'all', names: [], replace: {} },
        tools: { mode: 'all', names: [], replace: {} },
        messages: { mode: 'all', names: [], replace: {} },
        prompt: { prefix: '', suffix: '' },
      },
    },
    bindings: [],
    sessions: {},
  }
  const stampText = JSON.stringify(stampState, null, 2) + '\n'
  writeFileSync(coreFile, stampText)
  const stampBefore = await loadHost.call('state', {})
  if (!stampBefore.ok || stampBefore.value.profiles.find((entry) => entry.id === 'stamp-profile')?.label !== 'AAAA') {
    throw new Error('stamp fixture failed to load')
  }
  const oldStat = statSync(coreFile)
  const replacedText = stampText.replace('"label": "AAAA"', '"label": "BBBB"')
  if (replacedText === stampText || Buffer.byteLength(replacedText) !== Buffer.byteLength(stampText)) {
    throw new Error('stamp fixture replacement was not same-size')
  }
  const stampTemp = coreFile + '.same-size-temp'
  writeFileSync(stampTemp, replacedText)
  utimesSync(stampTemp, oldStat.atimeMs / 1000, oldStat.mtimeMs / 1000)
  renameSync(stampTemp, coreFile)
  const restoredStat = statSync(coreFile)
  if (restoredStat.mtimeMs !== oldStat.mtimeMs || restoredStat.size !== oldStat.size || restoredStat.ino === oldStat.ino) {
    throw new Error('stamp fixture could not create a same-size same-mtime replacement')
  }
  const stampAfter = await loadHost.call('state', {})
  const stampReloaded = stampAfter.value.profiles.find((entry) => entry.id === 'stamp-profile')
  if (!stampReloaded || stampReloaded.label !== 'BBBB') {
    throw new Error('same-size same-mtime rewrite was skipped by refresh: ' + JSON.stringify(stampReloaded && stampReloaded.label))
  }
  console.log('REFRESH STAMP INODE/CTIME OK')

  // R10: a stale refresh read cannot overwrite a concurrent commit.
  const raceHome = testHome + '/state-refresh-race-home'
  const raceFile = raceHome + '/storages/context-presets/state.json'
  rmSync(raceHome, { recursive: true, force: true })
  mkdirSync(raceHome + '/storages/context-presets', { recursive: true })
  const { Store } = hostModule
  const raceEnv = process.env.DSH_HOME
  process.env.DSH_HOME = raceHome
  try {
    writeFileSync(raceFile, JSON.stringify({ version: 6, defaultProfile: 'default', profiles: { default: { id: 'default', label: 'Default' } }, bindings: [], sessions: {} }))
    const reader = new Store({})
    await reader.ready()
    const writer = new Store({})
    await writer.ready()
    await writer.mutate((state) => { state.profiles.mid = { id: 'mid', label: 'Mid' } })
    const originalRead = reader.readStateFile.bind(reader)
    let releaseRead
    const readGate = new Promise((resolve) => { releaseRead = resolve })
    let readStarted
    const readHit = new Promise((resolve) => { readStarted = resolve })
    let paused = false
    reader.readStateFile = async (path) => {
      const text = await originalRead(path)
      if (!paused) {
        paused = true
        readStarted()
        await readGate
      }
      return text
    }
    const refreshing = reader.refresh()
    await readHit
    await writer.mutate((state) => { state.profiles.newer = { id: 'newer', label: 'Newer' } })
    releaseRead()
    await refreshing
    if (!reader.state.profiles.mid || !reader.state.profiles.newer) {
      throw new Error('stale refresh overwrote committed state: ' + JSON.stringify(Object.keys(reader.state.profiles)))
    }
  } finally {
    process.env.DSH_HOME = raceEnv
  }
  console.log('REFRESH COMMIT RACE OK')

  // R11: deleting a future-version file resets the read-only guard.
  writeFileSync(coreFile, JSON.stringify({ version: 7, defaultProfile: 'future', profiles: { future: { id: 'future', label: 'Future' } }, bindings: [], sessions: {} }))
  const futureRead = await loadHost.call('state', {})
  if (!futureRead.ok) throw new Error('future-version state did not stay readable')
  const futureRefused = await loadHost.call('save-profile', { profile: coreProfile('future-refused', { label: 'Refused' }) })
  if (futureRefused.ok !== false || !/newer/.test(futureRefused.error.message)) {
    throw new Error('future-version file was overwritten: ' + JSON.stringify(futureRefused))
  }
  if (JSON.parse(readFileSync(coreFile, 'utf8')).version !== 7) throw new Error('future-version file bytes changed')
  rmSync(coreFile, { force: true })
  const futureRecovered = await loadHost.call('save-profile', { profile: coreProfile('future-recovered', { label: 'Recovered' }) })
  if (!futureRecovered.ok) throw new Error('future-version guard did not reset after deleting the file: ' + JSON.stringify(futureRecovered))
  const futureDisk = JSON.parse(readFileSync(coreFile, 'utf8'))
  if (futureDisk.version !== 6 || !futureDisk.profiles['future-recovered']) {
    throw new Error('write after deleting future-version file did not persist v6 state')
  }
  console.log('FUTURE VERSION DELETE RECOVERY OK')
} finally {
  if (loadHost !== null) await loadHost.dispose()
  if (coreHost !== null) await coreHost.dispose()
  await new Promise((resolve) => setTimeout(resolve, 20))
  process.env.DSH_HOME = previousCoreHome
}
console.log('HOST STATE/RPC CORE REGRESSIONS OK')

// --- Host runtime capture/scope regressions ---------------------------------
// R1: complete prompt persona suffix and prefix+suffix composition.
{
  const suffixShadow = await pinComplete(completeProfile('complete-suffix', {
    prompt: { prefix: '', suffix: 'S {{model}} {{unknown}}' },
  }))
  if (!suffixShadow || suffixShadow.complete !== true || suffixShadow.text !== 'S complete-model {{unknown}}' || suffixShadow.interpolate !== false) {
    throw new Error('complete suffix shadow wrong: ' + JSON.stringify(suffixShadow))
  }
  const suffixCapture = await captureCompleteSection('S complete-model {{unknown}}')
  if (!suffixCapture || suffixCapture.on !== true || suffixCapture.overridden !== true
    || suffixCapture.text !== 'S complete-model {{unknown}}' || suffixCapture.source !== 'Complete persona') {
    throw new Error('complete suffix capture wrong: ' + JSON.stringify(suffixCapture))
  }
  const bothShadow = await pinComplete(completeProfile('complete-both', {
    prompt: { prefix: 'P {{model}}', suffix: 'S {{model}}' },
  }))
  if (!bothShadow || bothShadow.complete !== true || bothShadow.text !== 'P complete-model\n\nS complete-model' || bothShadow.interpolate !== false) {
    throw new Error('complete prefix+suffix shadow wrong: ' + JSON.stringify(bothShadow))
  }
  console.log('COMPLETE SUFFIX OK', JSON.stringify({ suffix: suffixShadow.text, both: bothShadow.text }))
}

// R2: skills cache follows host preset/step scope; step capture keeps the
// preset recorded at assembly time after a later host-preset switch.
{
  const removeOwned = directHost.addSection(directHost.presetKeys.standard, {
    name: 'standard:owned', order: 300, text: 'Standard owned section',
  })
  try {
    const sourceScan = await directHost.call('rescan', {})
    if (!sourceScan.ok) throw new Error('runtime source scan failed: ' + JSON.stringify(sourceScan.error))

    const ownerAgent = directHost.makeAgent('direct-owner-snapshot', 'standard')
    await directHost.created(ownerAgent)
    const ownerPin = await directHost.call('set-session', { session: 'direct-owner-snapshot', profile: 'direct-default', view: 'chip' })
    if (!ownerPin.ok) throw new Error('owner snapshot pin failed: ' + JSON.stringify(ownerPin.error))
    await directHost.waterfall(ownerAgent, directHost.captureToolStep(ownerAgent))
    directHost.switchHostPreset(ownerAgent, 'chat')
    const ownerState = await directHost.call('state', { session: 'direct-owner-snapshot' })
    if (!ownerState.ok || !ownerState.value.capture) throw new Error('owner snapshot state failed')
    const ownedRow = ownerState.value.capture.sections.find((row) => row.name === 'standard:owned')
    if (!ownedRow || ownedRow.origin !== 'preset' || ownedRow.provider !== 'standard') {
      throw new Error('capture followed the viewing-time preset instead of the step preset: ' + JSON.stringify(ownedRow))
    }

    const cacheAgent = directHost.makeAgent('direct-skills-cache', 'standard')
    await directHost.created(cacheAgent)
    const cachePin = await directHost.call('set-session', { session: 'direct-skills-cache', profile: 'direct-default', view: 'chip' })
    if (!cachePin.ok) throw new Error('skills cache pin failed: ' + JSON.stringify(cachePin.error))
    await directHost.waterfall(cacheAgent, directHost.captureToolStep(cacheAgent))
    const firstCacheState = await directHost.call('state', { session: 'direct-skills-cache' })
    const firstSkills = firstCacheState.value.capture.skills.map((row) => row.name)
    if (!firstSkills.includes('office')) throw new Error('standard preset skill cache fixture wrong: ' + JSON.stringify(firstSkills))
    directHost.switchHostPreset(cacheAgent, 'chat')
    await directHost.waterfall(cacheAgent, directHost.captureToolStep(cacheAgent))
    const secondCacheState = await directHost.call('state', { session: 'direct-skills-cache' })
    const secondSkills = secondCacheState.value.capture.skills.map((row) => row.name)
    if (!secondSkills.includes('chat-skill') || secondSkills.includes('office')) {
      throw new Error('skills capture reused the previous host preset cache: ' + JSON.stringify(secondSkills))
    }
    console.log('SKILLS CACHE SCOPE + STEP PRESET OWNER OK', JSON.stringify({ owner: ownedRow.provider, before: firstSkills, after: secondSkills }))
  } finally {
    removeOwned()
  }
}

// R3: PTC explicit empty declarations admit no tool, including SDK bindings.
{
  const emptyPtcAgent = directHost.makeAgent('direct-ptc-empty', 'ptc', { provider: 'cpa', model: 'm1' })
  await directHost.created(emptyPtcAgent)
  const emptyPtcPin = await directHost.call('set-session', { session: 'direct-ptc-empty', profile: 'direct-empty', view: 'chip' })
  if (!emptyPtcPin.ok) throw new Error('empty PTC pin failed: ' + JSON.stringify(emptyPtcPin.error))
  await directHost.waterfall(emptyPtcAgent, { declarations: [] })
  const emptyPtcState = await directHost.call('state', { session: 'direct-ptc-empty' })
  if (!emptyPtcState.ok || !emptyPtcState.value.capture) throw new Error('empty PTC state failed')
  const ptcEmptyCapture = emptyPtcState.value.capture
  const ptcEmptyRun = ptcEmptyCapture.tools.find((row) => row.name === 'run_code')
  if (!ptcEmptyRun || ptcEmptyRun.on !== false || ptcEmptyRun.sent !== false) {
    throw new Error('PTC empty declarations still admitted run_code: ' + JSON.stringify(ptcEmptyRun))
  }
  for (const name of ['shared_tool', 'sdk_example']) {
    const row = ptcEmptyCapture.tools.find((item) => item.name === name)
    if (!row || row.on !== false) throw new Error('PTC empty declarations left SDK binding active (' + name + '): ' + JSON.stringify(row))
  }
  console.log('PTC EMPTY ADMISSION OK')
}

// R4: a complete section with a non-persona name still receives persona
// prefix/suffix wrapped around the complete content.
{
  const removeCompleteBody = directHost.addSection(directHost.presetKeys.standard, {
    name: 'standard:body', order: 700, text: 'Standard host body', complete: true,
  })
  try {
    const bodySaved = await directHost.call('save-profile', {
      profile: directProfile('direct-complete-body', { prompt: { prefix: 'Pre {{model}}', suffix: 'Suf {{model}}' } }),
    })
    if (!bodySaved.ok) throw new Error('complete body profile save failed: ' + JSON.stringify(bodySaved.error))
    const bodyAgent = directHost.makeAgent('direct-complete-body', 'standard', { provider: 'cpa', model: 'm1' })
    await directHost.created(bodyAgent)
    const bodyPin = await directHost.call('set-session', { session: 'direct-complete-body', profile: 'direct-complete-body', view: 'chip' })
    if (!bodyPin.ok) throw new Error('complete body pin failed: ' + JSON.stringify(bodyPin.error))
    const bodyAssembly = await directHost.systemPrompt.assemble({ scope: bodyAgent, modelSelection: bodyAgent.selection })
    const bodySection = bodyAssembly.sections.find((section) => section.name === 'standard:body')
    if (!bodySection || bodySection.text !== 'Pre m1\n\nStandard host body\n\nSuf m1' || bodySection.complete !== true) {
      throw new Error('non-persona complete section lost persona prefix/suffix: ' + JSON.stringify(bodyAssembly.sections))
    }
    console.log('COMPLETE NON-PERSONA WRAPPING OK')
  } finally {
    removeCompleteBody()
  }
}

// R5: mixed host (direct tools/systemPrompt + injected skills) completes skill
// discovery through the injected fiber; failures retry and logs are redacted.
{
  const mixedSaved = await directHost.call('save-profile', {
    profile: directProfile('direct-mixed-skills', {
      skills: { mode: 'except', names: ['chat-skill'], replace: {} },
      tools: { mode: 'except', names: ['route_tool'], replace: {} },
    }),
  })
  if (!mixedSaved.ok) throw new Error('mixed host profile save failed: ' + JSON.stringify(mixedSaved.error))
  const mixedAgent = directHost.makeAgent('direct-mixed-skills', 'chat')
  const originalMixedGet = mixedAgent.ctx.get
  let mixedFail = { list: true, register: false }
  let mixedListCalls = 0
  let mixedRegisterCalls = 0
  let mixedInjectCalls = 0
  const mixedService = {
    async list() {
      mixedListCalls += 1
      if (mixedFail.list) throw new Error('PRIVATE_MIXED_LIST_ERROR')
      return [{ name: 'chat-skill', description: 'Chat skill', provider: 'chat' }]
    },
    register(skill) {
      mixedRegisterCalls += 1
      if (mixedFail.register) throw new Error('PRIVATE_MIXED_REGISTER_ERROR')
      if (!(mixedAgent.__skillShadows instanceof Map)) mixedAgent.__skillShadows = new Map()
      mixedAgent.__skillShadows.set(skill.name, { ...skill })
      return () => { mixedAgent.__skillShadows.delete(skill.name) }
    },
  }
  mixedAgent.ctx.get = (name) => (name === 'skills' ? undefined : originalMixedGet(name))
  mixedAgent.ctx.inject = (deps, callback) => {
    if (deps.includes('skills')) {
      mixedInjectCalls += 1
      callback({ skills: mixedService })
    }
    return { dispose: async () => {} }
  }
  const mixedWarnings = []
  const originalMixedWarn = console.warn
  console.warn = (line) => mixedWarnings.push(String(line))
  try {
    await directHost.created(mixedAgent)
    const firstMixed = await directHost.call('set-session', { session: 'direct-mixed-skills', profile: 'direct-mixed-skills', view: 'chip' })
    if (!firstMixed.ok) throw new Error('mixed host pin failed: ' + JSON.stringify(firstMixed.error))
    if (!directHost.layers.ensure(mixedAgent).restrictions.length) throw new Error('mixed host lost direct tool restriction')
    if (mixedAgent.__skillShadows && mixedAgent.__skillShadows.has('chat-skill')) {
      throw new Error('mixed host installed a skill shadow before discovery succeeded')
    }
    mixedFail = { list: false, register: true }
    const secondMixed = await directHost.call('sync-selection', { session: 'direct-mixed-skills', view: 'chip' })
    if (!secondMixed.ok) throw new Error('mixed host retry 1 failed: ' + JSON.stringify(secondMixed.error))
    if (mixedAgent.__skillShadows && mixedAgent.__skillShadows.has('chat-skill')) {
      throw new Error('mixed host committed skill shadows after a registration failure')
    }
    mixedFail = { list: false, register: false }
    const thirdMixed = await directHost.call('sync-selection', { session: 'direct-mixed-skills', view: 'chip' })
    if (!thirdMixed.ok) throw new Error('mixed host retry 2 failed: ' + JSON.stringify(thirdMixed.error))
    if (!mixedAgent.__skillShadows || !mixedAgent.__skillShadows.has('chat-skill')) {
      throw new Error('mixed host did not register the injected skill shadow after retries')
    }
    const beforeIdle = { list: mixedListCalls, register: mixedRegisterCalls }
    await directHost.call('sync-selection', { session: 'direct-mixed-skills', view: 'chip' })
    if (mixedListCalls !== beforeIdle.list || mixedRegisterCalls !== beforeIdle.register) {
      throw new Error('mixed host repeated skill work after the signature was committed')
    }
    if (mixedInjectCalls < 1) throw new Error('mixed host never used the skills injection fallback')
    if (mixedWarnings.some((line) => line.includes('PRIVATE_MIXED'))) {
      throw new Error('mixed host forwarded raw host skill errors to the log: ' + JSON.stringify(mixedWarnings))
    }
    if (!mixedWarnings.some((line) => line.includes('skill discovery failed') || line.includes('skill restriction failed'))) {
      throw new Error('mixed host did not log the skill failure: ' + JSON.stringify(mixedWarnings))
    }
    console.log('MIXED HOST SKILL FALLBACK + RETRY OK', JSON.stringify({ inject: mixedInjectCalls, list: mixedListCalls, register: mixedRegisterCalls }))
  } finally {
    console.warn = originalMixedWarn
  }
}

// R6: complete/tool shadow registration failures do not commit signatures and
// are retried on the next ordinary apply; raw host error text stays out of logs.
{
  const retryCompleteSave = await directHost.call('save-profile', {
    profile: directProfile('direct-retry-complete', {
      sections: { mode: 'all', names: [], replace: { 'deployment:persona-prefix': 'Retry persona' } },
    }),
  })
  if (!retryCompleteSave.ok) throw new Error('complete retry profile save failed')
  const retryCompleteAgent = directHost.makeAgent('direct-retry-complete', 'chat')
  await directHost.created(retryCompleteAgent)
  const originalEnsure = directHost.layers.ensure
  let failComplete = true
  directHost.layers.ensure = function (scope) {
    if (failComplete && scope === retryCompleteAgent) throw new Error('PRIVATE_COMPLETE_ERROR')
    return originalEnsure.call(this, scope)
  }
  const completeWarnings = []
  const originalRetryWarn = console.warn
  console.warn = (line) => completeWarnings.push(String(line))
  try {
    const failedPin = await directHost.call('set-session', { session: 'direct-retry-complete', profile: 'direct-retry-complete', view: 'chip' })
    if (!failedPin.ok) throw new Error('complete failure pin failed: ' + JSON.stringify(failedPin.error))
  } finally {
    directHost.layers.ensure = originalEnsure
    console.warn = originalRetryWarn
  }
  const beforeCompleteRetry = directHost.effectivePersona(retryCompleteAgent)
  if (!beforeCompleteRetry || beforeCompleteRetry.text !== 'Chat persona' || beforeCompleteRetry.complete !== true) {
    throw new Error('failed complete shadow still changed the prompt: ' + JSON.stringify(beforeCompleteRetry))
  }
  if (completeWarnings.some((line) => line.includes('PRIVATE_COMPLETE_ERROR'))) {
    throw new Error('complete shadow failure log leaked raw host error: ' + JSON.stringify(completeWarnings))
  }
  if (!completeWarnings.some((line) => line.includes('complete section shadow skipped'))) {
    throw new Error('complete shadow failure was not logged: ' + JSON.stringify(completeWarnings))
  }
  const retryCompletePin = await directHost.call('sync-selection', { session: 'direct-retry-complete', view: 'chip' })
  if (!retryCompletePin.ok) throw new Error('complete retry apply failed: ' + JSON.stringify(retryCompletePin.error))
  const afterCompleteRetry = directHost.effectivePersona(retryCompleteAgent)
  if (!afterCompleteRetry || afterCompleteRetry.text !== 'Retry persona' || afterCompleteRetry.complete !== true) {
    throw new Error('complete shadow was not retried after a failed registration: ' + JSON.stringify(afterCompleteRetry))
  }
  console.log('COMPLETE SHADOW RETRY OK')

  const retryToolsSave = await directHost.call('save-profile', {
    profile: directProfile('direct-retry-tools', { tools: { mode: 'except', names: ['route_tool'], replace: {} } }),
  })
  if (!retryToolsSave.ok) throw new Error('tool retry profile save failed')
  const retryToolsAgent = directHost.makeAgent('direct-retry-tools', 'chat')
  await directHost.created(retryToolsAgent)
  const originalToolsGet = retryToolsAgent.ctx.get
  let failToolRestrict = true
  retryToolsAgent.ctx.get = (name) => {
    const value = originalToolsGet(name)
    if (name === 'tools' && value) {
      return {
        ...value,
        restrict(filter) {
          if (failToolRestrict) throw new Error('PRIVATE_TOOL_ERROR')
          return value.restrict(filter)
        },
      }
    }
    return value
  }
  const toolWarnings = []
  const originalToolWarn = console.warn
  console.warn = (line) => toolWarnings.push(String(line))
  try {
    const failedToolPin = await directHost.call('set-session', { session: 'direct-retry-tools', profile: 'direct-retry-tools', view: 'chip' })
    if (!failedToolPin.ok) throw new Error('tool failure pin failed: ' + JSON.stringify(failedToolPin.error))
  } finally {
    failToolRestrict = false
    console.warn = originalToolWarn
  }
  const beforeToolRetry = directHost.layers.ensure(retryToolsAgent).restrictions.length
  if (beforeToolRetry !== 0) throw new Error('failed tool restrict was still installed: ' + beforeToolRetry)
  if (toolWarnings.some((line) => line.includes('PRIVATE_TOOL_ERROR'))) {
    throw new Error('tool restriction failure log leaked raw host error: ' + JSON.stringify(toolWarnings))
  }
  if (!toolWarnings.some((line) => line.includes('tool restriction skipped'))) {
    throw new Error('tool restriction failure was not logged: ' + JSON.stringify(toolWarnings))
  }
  const retryToolsPin = await directHost.call('sync-selection', { session: 'direct-retry-tools', view: 'chip' })
  if (!retryToolsPin.ok) throw new Error('tool retry apply failed: ' + JSON.stringify(retryToolsPin.error))
  const afterToolRetry = directHost.layers.ensure(retryToolsAgent).restrictions.length
  if (afterToolRetry < 1) throw new Error('tool restriction was not retried after a failed apply')
  console.log('TOOL RESTRICTION RETRY OK')
}

// R7: a manual pin refreshes model-derived shadows on model/selection even when
// no direct services exist (async injection fallback).
{
  const manualFallbackSaved = await directHost.call('save-profile', {
    profile: directProfile('direct-manual-fallback', {
      contexts: { mode: 'all', names: [], replace: { 'working-directory:current': 'fb {{model}}' } },
      prompt: { prefix: 'ManualFB {{model}}', suffix: '' },
    }),
  })
  if (!manualFallbackSaved.ok) throw new Error('manual fallback profile save failed: ' + JSON.stringify(manualFallbackSaved.error))
  const manualFallbackAgent = directHost.makeAgent('direct-manual-fallback', 'chat', { provider: 'cpa', model: 'm1' })
  await directHost.created(manualFallbackAgent)
  manualFallbackAgent.ctx.get = () => undefined
  manualFallbackAgent.ctx.inject = (deps, callback) => {
    const scoped = {}
    if (deps.includes('systemPrompt')) {
      scoped.systemPrompt = {
        layers: directHost.layers,
        section: (shadow) => directHost.addSection(manualFallbackAgent, shadow),
        context: (entry) => directHost.addContext(manualFallbackAgent, entry),
      }
    }
    if (deps.includes('tools')) {
      scoped.tools = {
        layers: directHost.layers,
        getAll: (scope) => directHost.toolsService.getAll(scope),
        restrict: (filter) => {
          const layer = directHost.layers.ensure(manualFallbackAgent)
          const compiled = {}
          if (filter && filter.deny !== undefined) compiled.deny = new Set(filter.deny)
          if (filter && filter.allow !== undefined) compiled.allow = new Set(filter.allow)
          layer.restrictions.push(compiled)
          return () => {
            const at = layer.restrictions.indexOf(compiled)
            if (at >= 0) layer.restrictions.splice(at, 1)
          }
        },
        guard: (guard) => {
          const layer = directHost.layers.ensure(manualFallbackAgent)
          layer.guards.push(guard)
          return () => {
            const at = layer.guards.indexOf(guard)
            if (at >= 0) layer.guards.splice(at, 1)
          }
        },
      }
    }
    if (deps.includes('skills')) {
      scoped.skills = {
        list: async () => [],
        register: (skill) => {
          if (!(manualFallbackAgent.__skillShadows instanceof Map)) manualFallbackAgent.__skillShadows = new Map()
          manualFallbackAgent.__skillShadows.set(skill.name, { ...skill })
          return () => { manualFallbackAgent.__skillShadows.delete(skill.name) }
        },
      }
    }
    callback(scoped)
    return { dispose: async () => {} }
  }
  const manualFallbackPin = await directHost.call('set-session', {
    session: 'direct-manual-fallback', profile: 'direct-manual-fallback', view: 'chip',
  })
  if (!manualFallbackPin.ok) throw new Error('manual fallback pin failed: ' + JSON.stringify(manualFallbackPin.error))
  const fallbackBefore = directHost.effectivePersona(manualFallbackAgent)
  if (!fallbackBefore || fallbackBefore.text !== 'ManualFB m1' || fallbackBefore.complete !== true) {
    throw new Error('manual fallback initial complete shadow wrong: ' + JSON.stringify(fallbackBefore))
  }
  const fallbackContextBefore = (await directHost.systemPrompt.assemble({ scope: manualFallbackAgent, modelSelection: manualFallbackAgent.selection }))
    .contexts.find((entry) => entry.name === 'working-directory:current')
  if (!fallbackContextBefore || fallbackContextBefore.text !== 'fb m1') {
    throw new Error('manual fallback initial context shadow wrong: ' + JSON.stringify(fallbackContextBefore))
  }
  directHost.selectModel(manualFallbackAgent, { provider: 'cpa', model: 'm2' })
  await waitForValue(() => directHost.effectivePersona(manualFallbackAgent), (persona) => persona && persona.text === 'ManualFB m2', 'manual fallback model switch did not refresh complete shadow')
  const fallbackContextAfter = (await directHost.systemPrompt.assemble({ scope: manualFallbackAgent, modelSelection: manualFallbackAgent.selection }))
    .contexts.find((entry) => entry.name === 'working-directory:current')
  if (!fallbackContextAfter || fallbackContextAfter.text !== 'fb m2') {
    throw new Error('manual fallback model switch did not refresh context shadow: ' + JSON.stringify(fallbackContextAfter))
  }
  console.log('MANUAL FALSE-DIRECT FALLBACK OK')
}

// R8: concurrent rescan calls share one scan promise and both return the new
// capture instead of the previous global snapshot.
{
  const originalAssemble = directHost.ctx.systemPrompt.assemble
  let releaseGate
  let gateHit = false
  let globalAssembleCalls = 0
  const gate = new Promise((resolve) => { releaseGate = resolve })
  directHost.ctx.systemPrompt.assemble = async (options = {}) => {
    if (options.scope === undefined) globalAssembleCalls += 1
    const result = await originalAssemble.call(directHost.ctx.systemPrompt, options)
    if (options.scope === undefined && !gateHit) {
      gateHit = true
      await gate
    }
    return result
  }
  try {
    const firstScan = directHost.call('rescan', {})
    for (let attempt = 0; attempt < 100 && !gateHit; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 0))
    if (!gateHit) throw new Error('rescan gate was never reached')
    const secondScan = directHost.call('rescan', {})
    await settle(5)
    releaseGate()
    const [firstResult, secondResult] = await Promise.all([firstScan, secondScan])
    if (!firstResult.ok || !secondResult.ok) throw new Error('concurrent rescan failed: ' + JSON.stringify([firstResult.error, secondResult.error]))
    if (!firstResult.value.capture || !secondResult.value.capture || firstResult.value.capture.id !== secondResult.value.capture.id) {
      throw new Error('concurrent rescan returned different captures: ' + JSON.stringify([firstResult.value.capture && firstResult.value.capture.id, secondResult.value.capture && secondResult.value.capture.id]))
    }
    if (globalAssembleCalls !== 1) throw new Error('concurrent rescan ran ' + globalAssembleCalls + ' global assemblies')
    if (firstResult.value.scanning !== false || secondResult.value.scanning !== false) {
      throw new Error('concurrent rescan left scanning true')
    }
    console.log('RESCAN SHARED PROMISE OK', firstResult.value.capture.id)
  } finally {
    directHost.ctx.systemPrompt.assemble = originalAssemble
  }
}

// R9: a disk catalog loaded fresh without a source index must not label host
// builtin entries as preset entries.
{
  const attributionHome = testHome + '/runtime-source-attribution-home'
  rmSync(attributionHome, { recursive: true, force: true })
  mkdirSync(attributionHome + '/storages/context-presets', { recursive: true })
  writeFileSync(attributionHome + '/storages/context-presets/catalog.json', JSON.stringify({
    version: 1,
    sessions: {},
    global: { id: 'disk-global-source', at: Date.now(), scope: 'global', sections: [] },
    truncated: false,
  }, null, 2) + '\n')
  const attributionHost = makeDirectHostCtx()
  const attributionDisposers = []
  const originalAttributionEffect = attributionHost.ctx.effect
  attributionHost.ctx.effect = (fn) => {
    const dispose = originalAttributionEffect(fn)
    attributionDisposers.push(dispose)
    return dispose
  }
  const previousAttributionHome = process.env.DSH_HOME
  process.env.DSH_HOME = attributionHome
  try {
    apply(attributionHost.ctx)
    const attributionAgent = attributionHost.makeAgent('direct-attribution', 'standard')
    await attributionHost.created(attributionAgent)
    const attributionPin = await attributionHost.call('set-session', { session: 'direct-attribution', profile: 'default', view: 'chip' })
    if (!attributionPin.ok) throw new Error('attribution pin failed: ' + JSON.stringify(attributionPin.error))
    await attributionHost.waterfall(attributionAgent, attributionHost.captureToolStep(attributionAgent))
    const attributionState = await attributionHost.call('state', { session: 'direct-attribution' })
    if (!attributionState.ok || !attributionState.value.capture) throw new Error('attribution state failed')
    const identityRow = attributionState.value.capture.sections.find((row) => row.name === 'harness:identity')
    if (!identityRow || identityRow.origin !== 'builtin' || identityRow.provider !== 'host') {
      throw new Error('host builtin section misattributed before the first source scan: ' + JSON.stringify(identityRow))
    }
    console.log('UNSCANNED SOURCE ATTRIBUTION OK')
  } finally {
    process.env.DSH_HOME = previousAttributionHome
    for (const dispose of attributionDisposers.splice(0).reverse()) {
      try { await dispose() } catch (error) { /* test cleanup */ }
    }
  }
}

// R10: concurrent first reads share one catalog load and keep disk captures.
{
  const concurrentHome = testHome + '/runtime-concurrent-load-home'
  rmSync(concurrentHome, { recursive: true, force: true })
  mkdirSync(concurrentHome + '/context-presets', { recursive: true })
  writeFileSync(concurrentHome + '/context-presets/catalog.json', JSON.stringify({
    version: 1,
    at: Date.now(),
    sessions: {
      'session-concurrent': {
        id: 'persisted-concurrent', at: Date.now(), scope: 'session', sessionId: 'session-concurrent',
        profileId: null, provider: null, model: null, ptc: false,
        sections: [{ name: 'harness:identity', channel: 'sections', group: 'harness', origin: 'builtin', provider: 'host', chars: 4, on: true, present: true, blocked: false, overridden: false, text: 'disk', source: 'disk' }],
        contexts: [], tools: [], skills: [], messages: [],
        totals: { sections: 4, contexts: 0, tools: 0, skills: 0, messages: 0, all: 4 },
        host: { system: null, tools: null, messages: null, window: null },
      },
    },
    global: { id: 'disk-global-concurrent', at: Date.now(), scope: 'global', sections: [] },
    truncated: false,
  }, null, 2) + '\n')
  const previousConcurrentHome = process.env.DSH_HOME
  process.env.DSH_HOME = concurrentHome
  let concurrentHost = null
  try {
    concurrentHost = makeHostCtx()
    apply(concurrentHost.ctx)
    const [firstRead, secondRead] = await Promise.all([
      concurrentHost.call('state', { session: 'session-concurrent' }),
      concurrentHost.call('state', { session: 'session-concurrent' }),
    ])
    if (!firstRead.ok || !secondRead.ok) throw new Error('concurrent state failed')
    if (!firstRead.value.capture || !secondRead.value.capture
      || firstRead.value.capture.id !== 'persisted-concurrent'
      || secondRead.value.capture.id !== 'persisted-concurrent') {
      throw new Error('concurrent first read did not share the catalog load: ' + JSON.stringify([firstRead.value.capture && firstRead.value.capture.id, secondRead.value.capture && secondRead.value.capture.id]))
    }
    const globalRead = await concurrentHost.call('state', {})
    if (!globalRead.ok || !globalRead.value.capture || globalRead.value.capture.id !== 'disk-global-concurrent') {
      throw new Error('old disk global capture was overwritten by a concurrent scan: ' + JSON.stringify(globalRead.value && globalRead.value.capture && globalRead.value.capture.id))
    }
    console.log('CONCURRENT CATALOG LOAD OK')
  } finally {
    if (concurrentHost !== null) await concurrentHost.dispose()
    process.env.DSH_HOME = previousConcurrentHome
  }
}

// R11: failed catalog writes remove their temp file, and a small catalog is not
// marked truncated.
{
  const previousCatalogHome = process.env.DSH_HOME
  const catalogFailHome = testHome + '/runtime-catalog-fail-home'
  rmSync(catalogFailHome, { recursive: true, force: true })
  mkdirSync(catalogFailHome + '/storages/context-presets/catalog.json', { recursive: true })
  process.env.DSH_HOME = catalogFailHome
  let catalogFailHost = null
  try {
    catalogFailHost = makeHostCtx()
    apply(catalogFailHost.ctx)
    const catalogWarnings = []
    const originalCatalogWarn = console.warn
    console.warn = (line) => catalogWarnings.push(String(line))
    try {
      const failedScan = await catalogFailHost.call('rescan', {})
      if (!failedScan.ok) throw new Error('catalog failure rescan failed')
      await waitForValue(() => catalogWarnings, (lines) => lines.some((line) => line.includes('catalog persist failed')), 'catalog persist failure was not logged')
    } finally {
      console.warn = originalCatalogWarn
    }
    await waitForValue(
      () => readdirSync(catalogFailHome + '/storages/context-presets').filter((item) => item.includes('.tmp-')),
      (temps) => temps.length === 0,
      'failed catalog persist left a temporary file',
      2000,
    )
    rmSync(catalogFailHome + '/storages/context-presets/catalog.json', { recursive: true, force: true })
  } finally {
    if (catalogFailHost !== null) await catalogFailHost.dispose()
    process.env.DSH_HOME = previousCatalogHome
  }
  const catalogSmallHome = testHome + '/runtime-catalog-small-home'
  rmSync(catalogSmallHome, { recursive: true, force: true })
  mkdirSync(catalogSmallHome + '/storages/context-presets', { recursive: true })
  process.env.DSH_HOME = catalogSmallHome
  let catalogSmallHost = null
  try {
    catalogSmallHost = makeHostCtx()
    apply(catalogSmallHost.ctx)
    const smallScan = await catalogSmallHost.call('rescan', {})
    if (!smallScan.ok) throw new Error('small catalog rescan failed')
    const smallPath = catalogSmallHome + '/storages/context-presets/catalog.json'
    const smallId = smallScan.value.capture && smallScan.value.capture.id
    await waitForValue(
      () => (existsSync(smallPath) ? JSON.parse(readFileSync(smallPath, 'utf8')) : null),
      (catalog) => catalog && catalog.global && catalog.global.id === smallId,
      'small catalog was not written',
    )
    const smallCatalog = JSON.parse(readFileSync(smallPath, 'utf8'))
    if (smallCatalog.truncated !== false) throw new Error('untruncated catalog marked truncated: ' + JSON.stringify(smallCatalog.truncated))
    console.log('CATALOG TEMP CLEANUP + TRUNCATION FLAG OK')
  } finally {
    if (catalogSmallHost !== null) await catalogSmallHost.dispose()
    process.env.DSH_HOME = previousCatalogHome
  }
}
console.log('HOST RUNTIME CAPTURE REGRESSIONS OK')

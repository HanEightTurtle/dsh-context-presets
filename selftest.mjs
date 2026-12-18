// Offline smoke test: fake cordis context + fake web request/reply.
// Isolated data home so a real user's profiles are never touched.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const testHome = fileURLToPath(new URL('./.test-home', import.meta.url))
process.env.DSH_HOME = testHome
// Keep the catalog debounce short so the persistence assertions stay fast.
process.env.DSH_CONTEXT_PRESETS_PERSIST_MS = '30'
rmSync(process.env.DSH_HOME, { recursive: true, force: true })
mkdirSync(testHome + '/storages/context-presets', { recursive: true })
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
let effectCleanups = new Map()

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
    pendingEffects.push({ index, fn })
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

// Expand nested function components (Toggle, Styles) the way React would, but
// with their own hook scope: every component reuses one flat slot array, so a
// nested render must not consume the parent's hooks.
function expandTree(node) {
  if (Array.isArray(node)) return node.map(expandTree)
  if (!node || typeof node !== 'object') return node
  if (typeof node.type === 'function') {
    const saved = { slots: hookSlots, cursor: hookCursor, effects: pendingEffects }
    hookSlots = []
    hookCursor = 0
    pendingEffects = []
    try {
      return expandTree(node.type(node.props))
    } finally {
      hookSlots = saved.slots
      hookCursor = saved.cursor
      pendingEffects = saved.effects
    }
  }
  if (node.children) return { ...node, children: node.children.map(expandTree) }
  return node
}

function renderOnce() {
  if (renderInstance === null) return
  hookCursor = 0
  pendingEffects = []
  const tree = renderInstance.component(renderInstance.props)
  for (const effect of pendingEffects) {
    const previous = effectCleanups.get(effect.index)
    if (typeof previous === 'function') previous()
    const cleanup = effect.fn()
    if (typeof cleanup === 'function') effectCleanups.set(effect.index, cleanup)
    else effectCleanups.delete(effect.index)
  }
  renderInstance.tree = expandTree(tree)
}

function mount(component, props) {
  hookSlots = []
  hookCursor = 0
  pendingEffects = []
  effectCleanups = new Map()
  renderScheduled = false
  renderInstance = { component, props: props || {}, tree: null }
  renderOnce()
  return {
    tree: () => (renderInstance === null ? null : renderInstance.tree),
    unmount() {
      for (const cleanup of effectCleanups.values()) if (typeof cleanup === 'function') cleanup()
      effectCleanups = new Map()
      renderInstance = null
    },
  }
}

const settle = async (rounds = 10) => {
  for (let index = 0; index < rounds; index += 1) await new Promise((resolve) => setTimeout(resolve, 0))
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
if (client.inject.length !== 5) throw new Error('client inject missing')

const registrations = []
let rpcHandler = async () => ({ ok: true, value: {} })
const slotCtx = {
  inject(deps, callback) { callback({ slots: this.slots, connection: this.connection, sessions: this.sessions }) },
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

const { apply, version } = await import(new URL('./index.js', import.meta.url).href)
const packageJson = JSON.parse(readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8'))
if (packageJson.version !== version) throw new Error('package.json version ' + packageJson.version + ' != plugin version ' + version)
const handlers = new Map()
const on = (event, fn) => { const list = handlers.get(event) || []; list.push(fn); handlers.set(event, list); return () => {} }
const agents = new Map()
const restrictedSkills = []
const restrictedTools = []
const disposedFibers = []
const shadowedContexts = []
let mounted = null
let rejectNext = null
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
const globalPromptLayer = {
  sections: named([['harness:identity', { name: 'harness:identity', text: 'global identity' }]]),
  contexts: named([['working-directory:current', { name: 'working-directory:current', text: 'cwd C:/tmp' }]]),
}
const standardPromptLayer = {
  sections: named([
    ['deployment:persona-prefix', { name: 'deployment:persona-prefix', text: 'You are a coding agent powered by {{model}} model.' }],
    ['tool:read', { name: 'tool:read', text: 'Use the read tool.' }],
  ]),
  contexts: named([['harness:source', { name: 'harness:source', text: 'source text' }]]),
}
const globalToolsLayer = {
  tools: named([
    ['run_code', { definition: { name: 'run_code', description: 'run', parameters: { type: 'object' } } }],
    ['office_convert', { definition: { name: 'office_convert', description: 'convert', parameters: { type: 'object' } } }],
  ]),
}
const standardToolsLayer = {
  tools: named([
    ['pwsh', { definition: { name: 'pwsh', description: 'shell', parameters: { type: 'object' } } }],
    ['conditional_tool', { definition: { name: 'conditional_tool', description: 'conditional', parameters: { type: 'object' } } }],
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
    if (name === 'sessionProjections') return { snapshot: () => ({ values: { modelSelection: { pending: { provider: 'cpa', model: 'stale-default' }, lastUsed: null } } }) }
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
      tools: { schemas: () => [], definitions: () => [], restrict: () => () => {} },
      skills: { register: (skill) => { restrictedSkills.push(skill.name); return () => {} } },
      connection: { admit: () => ({ peer: { principal: { kind: 'owner' } } }), requestRejection: () => rejectNext },
      webServer: { register: (definition) => { mounted = definition; return () => {} } },
      effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    })
  },
  tools: {
    layers: {
      global: globalToolsLayer,
      scoped: new Map([[presetStandardKey, standardToolsLayer]]),
    },
    schemas: (scope) => {
      schemaCalls += 1
      const list = [
        { name: 'run_code', description: 'run', parameters: { type: 'object' } },
        { name: 'pwsh', description: 'shell', parameters: { type: 'object' } },
        { name: 'conditional_tool', description: 'conditional', parameters: { type: 'object' } },
        { name: 'mcp__playwright__browser_click', description: 'click', parameters: { type: 'object' } },
        { name: 'mcp__codegraph__search', description: 'search', parameters: { type: 'object' } },
      ]
      // Registered globally but absent from the agent preset: disabling it is
      // not an ineffective toggle.
      if (scope === undefined) list.push({ name: 'office_convert', description: 'convert', parameters: { type: 'object' } })
      return list
    },
    definitions: () => [],
    restrict: () => () => {},
  },
}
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
    inject(deps, callback) { callback({ tools: { definitions: () => [{ name: 'run_code' }, { name: 'pwsh' }, { name: 'conditional_tool' }], restrict: ({ deny }) => { restrictedTools.push(...(deny || [])); const blocked = (deny || []).filter((name) => name === 'pwsh'); if (blocked.length > 0) throw new Error('tools.restrict() names unknown global tool "pwsh"; known global tools: run_code'); return () => {} } }, skills: { register: (skill) => { restrictedSkills.push(skill.name); return () => {} } }, systemPrompt: { layers: { merge: () => new Map([['working-directory:current', { order: 10, required: true, text: 'cwd' }], ['harness:source', { order: 30, required: false, text: 'source', interpolate: false }], ['app:web-surface', { order: 40, required: false, text: 'web' }]]) }, context: (entry) => { shadowedContexts.push(entry); return () => {} } } }); return { dispose: async () => { disposedFibers.push(deps.join('+')) } } },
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
      if (key === 'c:/workspace-alpha') return { id: 'w-alpha', path: 'C:/workspace-alpha', title: 'Alpha' }
      if (key === 'c:/workspace-beta') return { id: 'w-beta', path: 'C:/workspace-beta', title: 'Beta' }
      return undefined
    },
  }
  if (name === 'sessionProjections') return { snapshot: () => ({ values: { modelSelection: { pending: { provider: 'cpa', model: 'stale-default' }, lastUsed: null } } }) }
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
const waterfall = (handlers.get('system-prompt/assemble') || [])[0]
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
  if (!row || row.suppressible !== false) throw new Error('immutable injection became switchable: ' + kind + ' ' + JSON.stringify(row))
}
const inventoryRuntime = inventory.value.capture.messages.find((row) => row.name === 'runtime-context')
if (!inventoryRuntime || inventoryRuntime.origin !== 'message' || inventoryRuntime.suppressible !== false) throw new Error('global inventory lost the runtime-context kind')
console.log('INVENTORY OK', JSON.stringify({ sections: inventorySections, skills: inventorySkills, messages: inventory.value.capture.messages.map((row) => row.name + ':' + row.origin) }))
if (!mounted) throw new Error('rpc route not registered')

async function call(method, payload) {
  const body = Buffer.from(JSON.stringify({ type: 'client-request', rpcId: 'r1', method, payload }))
  const req = { method: 'POST', url: '/context-presets-rpc/' + method, headers: { 'content-type': 'application/json' }, [Symbol.asyncIterator]: async function* () { yield body } }
  let status = 0
  let text = ''
  const res = { writeHead(code) { status = code }, end(value) { text = value === undefined ? '' : String(value) } }
  await mounted.handler(req, res)
  if (status !== 200) throw new Error('status ' + status + ' ' + text)
  return JSON.parse(text).result
}

async function post(endpoint, message) {
  const body = Buffer.from(JSON.stringify(message))
  const req = { method: 'POST', url: '/context-presets-rpc/' + endpoint, headers: { 'content-type': 'application/json' }, [Symbol.asyncIterator]: async function* () { yield body } }
  let status = 0
  let text = ''
  const res = { writeHead(code) { status = code }, end(value) { text = value === undefined ? '' : String(value) } }
  await mounted.handler(req, res)
  return { status, envelope: status === 200 ? JSON.parse(text) : null }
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
if (persistedMessage('tool-registry').suppressible !== false || persistedMessage('runtime-context').suppressible !== false) {
  throw new Error('legacy immutable message became switchable: ' + JSON.stringify(fromDisk.value.capture.messages))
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
const rejected = await post('save-profile', { type: 'client-request', rpcId: 'r2', method: 'save-profile', payload: { profile: { id: 'bad id', label: 'x' } } })
if (rejected.status !== 200) throw new Error('error response status ' + rejected.status)
const failure = rejected.envelope.result
if (failure.ok !== false) throw new Error('invalid profile id was accepted')
if (typeof failure.error.code !== 'string' || typeof failure.error.message !== 'string') throw new Error('error envelope lacks code/message')
if (!hasDetails(failure.error)) throw new Error('handler error envelope lacks a details object')
if (!failure.error.message.includes('profile id')) throw new Error('unexpected error message: ' + failure.error.message)
const mismatched = await post('rescan', { type: 'client-request', rpcId: 'r3', method: 'state', payload: {} })
if (mismatched.envelope.result.ok !== false) throw new Error('method/endpoint mismatch was accepted')
if (!hasDetails(mismatched.envelope.result.error)) throw new Error('method mismatch envelope lacks a details object')
const malformed = await post('state', { type: 'nonsense', rpcId: 'r4', method: 'state', payload: {} })
if (malformed.envelope.result.ok !== false) throw new Error('malformed client-request was accepted')
if (!hasDetails(malformed.envelope.result.error)) throw new Error('bad-request envelope lacks a details object')
console.log('ERROR ENVELOPE OK')
rejectNext = 403
const forbidden = await post('state', { type: 'client-request', rpcId: 'r5', method: 'state', payload: {} })
if (forbidden.status !== 403) throw new Error('host rejection not honored: ' + forbidden.status)
rejectNext = null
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
const bound = await call('apply', { format: 'unified', bindings: [{ id: 'b1', provider: 'cpa', model: 'deepseek-flash', profile: 'codex' }, { id: 'b2', model: 'gpt-6.2-*', profile: 'codex' }] })
if (!bound.ok) throw new Error('apply bindings failed')
const auto = await call('set-session', { session: 'session-test', profile: 'auto' })
if (!auto.ok) throw new Error('set-session auto failed')
const out2 = await waterfall(assembly, context, async () => assembly)
const identity = out2.sections.find((section) => section.name === 'harness:identity')
if (!identity || identity.text !== 'You are Codex.') throw new Error('identity replace failed: ' + JSON.stringify(identity))
if (out2.sections.some((section) => section.name === 'tool:read')) throw new Error('tool:read was not removed')
const state2 = await call('state', { session: 'session-test' })
if (state2.value.capture.profileId !== 'codex') throw new Error('binding did not resolve: ' + state2.value.capture.profileId)
if (state2.value.sessionPinned !== true) throw new Error('auto refresh did not lock the session')
const entry2 = await call('entry-text', { session: 'session-test', channel: 'sections', name: 'harness:identity' })
if (entry2.value.text !== 'You are Codex.') throw new Error('entry text not effective')
if (!entry2.value.source.includes('DeepSeek')) throw new Error('source lost')
// --- a fresh session previews bindings, then locks on the first human turn -----
let previewModel = 'deepseek-flash'
const session2 = { id: 'session-new', header: { cwd: 'C:/tmp' }, seq: 0, surface: { nodes: [] }, eventAt: () => undefined, requestHeader: () => null }
const agent2 = {
  session: session2,
  model: { current: () => ({ provider: 'cpa', model: previewModel }) },
  ctx: {
    on(event, fn) { const list = handlers.get('agent:' + event) || []; list.push(fn); handlers.set('agent:' + event, list); return () => {} },
    effect(fn) { fn(); return () => {} },
    inject(deps, callback) { callback({ tools: { definitions: () => [{ name: 'run_code' }, { name: 'pwsh' }, { name: 'conditional_tool' }], restrict: ({ deny }) => { restrictedTools.push(...(deny || [])); const blocked = (deny || []).filter((name) => name === 'pwsh'); if (blocked.length > 0) throw new Error('tools.restrict() names unknown global tool "pwsh"; known global tools: run_code'); return () => {} } }, skills: { register: (skill) => { restrictedSkills.push(skill.name); return () => {} } }, systemPrompt: { layers: { merge: () => new Map([['working-directory:current', { order: 10, required: true, text: 'cwd' }], ['harness:source', { order: 30, required: false, text: 'source', interpolate: false }], ['app:web-surface', { order: 40, required: false, text: 'web' }]]) }, context: (entry) => { shadowedContexts.push(entry); return () => {} } } }); return { dispose: async () => { disposedFibers.push(deps.join('+')) } } },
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
for (const fn of handlers.get('session/event') || []) fn(session2, { type: 'model/selection', data: { provider: 'cpa', model: 'other-model' } })
await new Promise((resolve) => setTimeout(resolve, 40))
const switchedPreview = await call('state', { session: 'session-new' })
if (switchedPreview.value.sessionPinned !== false) throw new Error('model switch pinned early')
if (switchedPreview.value.resolved !== 'default') throw new Error('unbound model did not preview default: ' + switchedPreview.value.resolved)
previewModel = 'deepseek-flash'
for (const fn of handlers.get('session/event') || []) fn(session2, { type: 'model/selection', data: { provider: 'cpa', model: 'deepseek-flash' } })
await new Promise((resolve) => setTimeout(resolve, 40))
const pre2 = (handlers.get('agent:agent/pre-step') || []).slice(-1)[0]
if (pre2 === undefined) throw new Error('second pre-step handler missing')
const claimed = [{ id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] }]
await pre2({ step: 1, messages: claimed, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: claimed }))
const locked = await call('state', { session: 'session-new' })
if (locked.value.sessionPinned !== true) throw new Error('first human turn did not lock')
if (locked.value.sessionProfile !== 'codex') throw new Error('first human turn used wrong profile: ' + locked.value.sessionProfile)
previewModel = 'other-model'
for (const fn of handlers.get('session/event') || []) fn(session2, { type: 'model/selection', data: { provider: 'cpa', model: 'other-model' } })
await new Promise((resolve) => setTimeout(resolve, 40))
const autoOther = await call('state', { session: 'session-new', selection: { provider: 'cpa', model: 'other-model' } })
if (autoOther.value.sessionProfile !== 'default') throw new Error('auto session did not switch to default: ' + autoOther.value.sessionProfile)
previewModel = 'deepseek-flash'
for (const fn of handlers.get('session/event') || []) fn(session2, { type: 'model/selection', data: { provider: 'cpa', model: 'deepseek-flash' } })
await new Promise((resolve) => setTimeout(resolve, 40))
const autoBack = await call('state', { session: 'session-new', selection: { provider: 'cpa', model: 'gpt-6.2-sol' } })
if (autoBack.value.sessionProfile !== 'codex') throw new Error('auto session did not switch back: ' + autoBack.value.sessionProfile)
previewModel = 'gpt-6.2-sol'
const solState = await call('state', { session: 'session-new', selection: { provider: 'cpa', model: 'gpt-6.2-sol' } })
if (solState.value.sessionProfile !== 'codex') throw new Error('live model lost to stale projection: ' + solState.value.sessionProfile)

// --- 'state' is a pure read; 'sync-selection' is the explicit write path --------
const stateFileEarly = testHome + '/storages/context-presets/state.json'
await new Promise((resolve) => setTimeout(resolve, 60))
const sessionsBefore = JSON.parse(readFileSync(stateFileEarly, 'utf8')).sessions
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
const wsSaved = await call('apply', { workspaceBindings: [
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
if (wsPreview.value.workspace !== 'C:/workspace-alpha') throw new Error('session workspace not resolved: ' + wsPreview.value.workspace)
if (wsPreview.value.workspaceBinding !== 'default') throw new Error('workspace binding not resolved: ' + wsPreview.value.workspaceBinding)
if (wsPreview.value.resolved !== 'default') throw new Error('workspace binding lost to model binding: ' + wsPreview.value.resolved)
if (wsPreview.value.sessionPinned !== false) throw new Error('workspace preview pinned early')
const wsSwitch = await call('state', { session: 'session-workspace', selection: { provider: 'cpa', model: 'gpt-6.2-sol' } })
if (wsSwitch.value.resolved !== 'default') throw new Error('model switch overrode the workspace binding: ' + wsSwitch.value.resolved)
wsModel = 'other-model'
for (const fn of handlers.get('session/event') || []) fn(wsSession, { type: 'model/selection', data: { provider: 'cpa', model: 'other-model' } })
await new Promise((resolve) => setTimeout(resolve, 40))
const wsPreviewSwitch = await call('state', { session: 'session-workspace', selection: { provider: 'cpa', model: 'other-model' } })
if (wsPreviewSwitch.value.resolved !== 'default' || wsPreviewSwitch.value.sessionPinned !== false) {
  throw new Error('pre-send model switch left the workspace binding: ' + JSON.stringify({ resolved: wsPreviewSwitch.value.resolved, pinned: wsPreviewSwitch.value.sessionPinned }))
}
wsModel = 'deepseek-flash'
const wsPre = (handlers.get('agent:agent/pre-step') || []).slice(-1)[0]
const wsMessages = [{ id: 'ws-u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello workspace' }] }]
await wsPre({ step: 1, messages: wsMessages, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: wsMessages }))
const wsAuto = await call('state', { session: 'session-workspace', selection: { provider: 'cpa', model: 'deepseek-flash' } })
if (wsAuto.value.sessionProfile !== 'default') throw new Error('first turn ignored the workspace binding: ' + wsAuto.value.sessionProfile)
wsModel = 'other-model'
for (const fn of handlers.get('session/event') || []) fn(wsSession, { type: 'model/selection', data: { provider: 'cpa', model: 'other-model' } })
await new Promise((resolve) => setTimeout(resolve, 40))
const wsSync = await call('state', { session: 'session-workspace', selection: { provider: 'cpa', model: 'other-model' } })
if (wsSync.value.sessionProfile !== 'default') throw new Error('model switch repinned away from the workspace: ' + wsSync.value.sessionProfile)
const wsManual = await call('set-session', { session: 'session-workspace', profile: 'codex', selection: { provider: 'cpa', model: 'other-model' } })
if (wsManual.value.sessionProfile !== 'codex' || wsManual.value.sessionMode !== 'manual') throw new Error('manual pick did not override the workspace binding')
const wsBack = await call('set-session', { session: 'session-workspace', profile: 'auto', selection: { provider: 'cpa', model: 'deepseek-flash' } })
if (wsBack.value.sessionProfile !== 'default') throw new Error('auto did not restore the workspace binding')
await call('apply', { workspaceBindings: [{ id: 'w2', path: 'C:/workspace-beta', profile: 'codex' }] })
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
await latePre({ step: 1, messages: lateMessages, modelSelection: { provider: 'cpa', model: 'other-model' } }, async () => ({ kind: 'enter', messages: lateMessages }))
const lateBefore = await call('state', { session: 'session-workspace-late', selection: { provider: 'cpa', model: 'other-model' } })
if (lateBefore.value.sessionProfile !== 'default') throw new Error('late session did not start on the default: ' + lateBefore.value.sessionProfile)
const liveBindings = (await call('state', {})).value.bindings.map((binding) => ({ id: binding.id, workspace: binding.workspace, model: binding.model, profile: binding.profile }))
liveBindings.push({ id: 'wlate', workspace: 'C:/workspace-late', model: '', profile: 'codex' })
const lateSaved = await call('apply', { format: 'unified', bindings: liveBindings })
if (!lateSaved.ok) throw new Error('late binding save failed: ' + JSON.stringify(lateSaved.error))
const lateAfter = await call('state', { session: 'session-workspace-late', selection: { provider: 'cpa', model: 'other-model' } })
if (lateAfter.value.sessionProfile !== 'codex') throw new Error('new binding did not repin an existing auto session: ' + lateAfter.value.sessionProfile)
const lateDoc = JSON.parse(readFileSync(stateFileEarly, 'utf8'))
if (!lateDoc.sessions['session-workspace-late'] || lateDoc.sessions['session-workspace-late'].profile !== 'codex') throw new Error('late binding was not persisted for the session')
console.log('LATE WORKSPACE BINDING OK', JSON.stringify(lateAfter.value.resolved))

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
await pre({ step: 2, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({
  messages: [
    { source: { kind: 'skill-catalog' }, content: [{ type: 'text', text: '- office: office skills' }] },
    { source: { kind: 'runtime-context' }, content: 'cwd C:/tmp' },
    { source: { kind: 'time-context' }, content: 'Time sampled while preparing turn 2, step 1: now' },
    { source: { kind: 'agent-instructions' }, content: 'workspace instructions' },
  ],
}))
await new Promise((resolve) => setTimeout(resolve, 60))
const after = await call('state', { session: 'session-test' })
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
await pre({ step: 3, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: [] }))
const clearedMessages = await call('state', { session: 'session-test' })
if (!clearedMessages.value.capture || clearedMessages.value.capture.messages.length !== 0) throw new Error('stale messages survived an empty step')
// A developer tool-registry note is appended directly to the session rather
// than returned by pre-step; the session observer must still pick it up.
for (const fn of handlers.get('session/event') || []) {
  fn(session, { type: 'developer/message', data: { turn: 3, step: 1, message: { source: { kind: 'tool-registry' }, content: 'tool list changed' } } })
}
const observed = await call('state', { session: 'session-test' })
const observedRow = observed.value.capture.messages.find((row) => row.name === 'tool-registry')
if (!observedRow || observedRow.origin !== 'message' || observedRow.suppressible !== false) throw new Error('direct developer message not captured: ' + JSON.stringify(observed.value.capture.messages))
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
const filteredDecision = await pre({ step: 4, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: injected }))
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
if (!keptRuntime || keptRuntime.on !== true || keptRuntime.suppressible !== false) throw new Error('runtime-context should stay read-only')
console.log('TIME CONTEXT TOGGLE OK')

// A direct session append observed while pre-step is still awaiting next()
// (for example a compaction checkpoint) must survive staging the decision.
const compactCheckpoint = { id: 'cp-being-observed', role: 'user', source: { kind: 'compact-checkpoint' }, content: [{ type: 'text', text: 'compaction checkpoint text' }] }
await pre({ step: 5, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => {
  for (const fn of handlers.get('session/event') || []) {
    fn(session, { type: 'user/message', data: compactCheckpoint })
  }
  return { kind: 'enter', messages: [{ source: { kind: 'runtime-context' }, content: 'cwd C:/tmp' }] }
})
const compactCapture = await call('state', { session: 'session-test' })
const compactRow = compactCapture.value.capture.messages.find((row) => row.name === 'compact-checkpoint')
if (!compactRow || compactRow.chars !== compactCheckpoint.content[0].text.length || compactRow.suppressible !== false) {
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
  tools: { mode: 'except', names: ['run_code', 'pwsh', 'office_convert'], replace: {} },
  prompt: { prefix: '', suffix: '' },
}
const savedToolset = await call('save-profile', { profile: toolset })
if (!savedToolset.ok) throw new Error('toolset profile save failed')
const pinnedToolset = await call('set-session', { session: 'session-test', profile: 'toolset' })
if (pinnedToolset.value.sessionProfile !== 'toolset') throw new Error('manual pin failed')
// The RPC refreshes the live agent eagerly because tools.resolve() runs before
// agent/pre-step. The restriction must exist before the next step starts.
if (!restrictedTools.includes('run_code')) throw new Error('set-session did not apply tool restrictions eagerly')
await pre({ step: 9, messages: [], modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: [] }))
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
if (runCodeRow.on !== false) throw new Error('restricted tool state wrong: ' + JSON.stringify(runCodeRow))
if (pwshRow.on !== true) throw new Error('unrestrictable tool must report the real state: ' + JSON.stringify(pwshRow))
if (officeRow.on !== false) throw new Error('global-only tool must not report as on: ' + JSON.stringify(officeRow))
const conditionalRow = toolRows.find((row) => row.name === 'conditional_tool')
if (!conditionalRow || conditionalRow.on !== true || conditionalRow.present !== true) throw new Error('conditional tool state wrong: ' + JSON.stringify(conditionalRow))
console.log('TOOL STATE OK', JSON.stringify(toolRows.map((row) => [row.name, row.on])))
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
await new Promise((resolve) => setTimeout(resolve, 150))
const midCatalog = JSON.parse(readFileSync(testHome + '/storages/context-presets/catalog.json', 'utf8'))
const midSessions = Object.values(midCatalog.sessions).filter((item) => item && item.scope === 'session' && Array.isArray(item.sections)).sort((a, b) => Number(b.at) - Number(a.at))
const midCapture = midSessions[0]
if (!midCapture) throw new Error('mid capture missing')
const midRow = midCapture.sections.find((row) => row.name === 'mid:text')
if (!midRow || midRow.text.length < 20000) throw new Error('normal capture was truncated: ' + (midRow ? midRow.text.length : 'missing'))
if (midCapture.truncated === true) throw new Error('normal capture marked truncated')
console.log('FULL TEXT OK', JSON.stringify({ text: midRow.text.length, truncated: midCapture.truncated === true }))

// --- the persisted catalog is bounded -------------------------------------------
const bigText = '预设'.repeat(95000)
const hugeAssembly = Object.assign({}, assembly, {
  sections: assembly.sections.concat([1, 2, 3, 4, 5].map((index) => ({ name: 'huge:' + index, text: bigText + index, order: 20000 + index }))),
})
await waterfall(hugeAssembly, context, async () => hugeAssembly)
await call('state', { session: 'session-test' })
await new Promise((resolve) => setTimeout(resolve, 150))
const rawCatalog = readFileSync(testHome + '/storages/context-presets/catalog.json', 'utf8')
const rawCatalogBytes = Buffer.byteLength(rawCatalog, 'utf8')
if (rawCatalogBytes > 900000) throw new Error('catalog not bounded: ' + rawCatalogBytes + ' bytes')
if (!rawCatalog.startsWith('{\n  "version": 1,\n') || !rawCatalog.endsWith('\n')) throw new Error('catalog.json is not pretty-printed with a trailing newline')
const parsedCatalog = JSON.parse(rawCatalog)
if (parsedCatalog.version !== 1 || !parsedCatalog.sessions) throw new Error('catalog shape: ' + parsedCatalog.version)
const persistedList = Object.values(parsedCatalog.sessions).filter((item) => item && item.scope === 'session' && Array.isArray(item.sections)).sort((a, b) => Number(b.at) - Number(a.at))
if (persistedList.length === 0) throw new Error('catalog has no session capture')
const persisted = persistedList[0]
if (parsedCatalog.truncated !== true) throw new Error('catalog truncation not recorded')
if (persisted.sections.length < 6) throw new Error('catalog lost rows: ' + persisted.sections.length)
if (persisted.sections.every((row) => row.text.length === 0)) throw new Error('catalog truncated every row to nothing')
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
await pre({ step: 10, messages: [], modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: [] }))
if (shadowedContexts.length !== shadowsBefore + 1) throw new Error('context shadow re-registered on the next pre-step')
const disposalsAfterFirst = disposedFibers.length
// Same tools/skills, contexts back to "all": the old shadow must be disposed and no
// new one registered, even though the tool/skill signature did not change.
contextOnly.contexts = { mode: 'all', names: [], replace: {} }
await call('save-profile', { profile: contextOnly })
await call('set-session', { session: 'session-test', profile: 'ctx-only' })
await pre({ step: 11, messages: [], modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: [] }))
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
if (noSdkOut.sections.some((section) => section.name === 'tools:sdk')) throw new Error('tools:sdk was not removed')
const noSdkState = await call('state', { session: 'session-test' })
const noSdkCapture = noSdkState.value.capture
if (noSdkCapture.ptc !== true) throw new Error('PTC was lost when the preset disabled tools:sdk')
if (noSdkCapture.totals.tools !== 0) throw new Error('PTC tool tokens were counted: ' + noSdkCapture.totals.tools)
if (!noSdkCapture.tools.every((row) => row.sent === false)) throw new Error('PTC tool rows were marked as sent')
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
if (badApply.ok !== false) throw new Error('apply accepted an invalid profile id')
// A rejected batch must not leak its already-validated entries into memory.
const atomicApply = await call('apply', { profiles: [{ ...profile, id: 'atomic-ok', label: 'Atomic' }, { id: 'bad id', label: 'x' }] })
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
if (cappedNames.value.profiles.find((entry) => entry.id === 'capped').sections.names.length !== 200) throw new Error('exclusion list was not capped at 200')
console.log('LEGACY CHANNELS OK')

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
let page = mount(pageComponent, {})
await settle()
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
  await openProfileTree()
  const row = profileRow(id)
  if (!row) throw new Error('profile tree row missing: ' + id)
  const button = findAll(row, (node) => node.type === 'button' && textOf(node) === glyph)[0]
  if (!button) throw new Error('profile tree action missing: ' + id + ' ' + glyph)
  button.props.onClick()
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

// #9: a parent draft that enables a saved-disabled entry must lock it in the
// branch immediately, not only after the parent draft is applied.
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
if (!branchToolSwitch || branchToolSwitch.props.disabled !== true) throw new Error('branch did not lock the entry the parent draft enabled')
if (!textOf(branchToolRead).includes('entries.badge.inherited')) throw new Error('branch did not mark the parent-draft entry as inherited')
await selectProfile('profile-1')
const reverted = entrySwitch(entryRow('tool:read'))
if (!reverted) throw new Error('tool:read switch missing after returning to the parent')
reverted.props.onClick()
await settle()
console.log('CLIENT DRAFT INHERITANCE OK')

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
if (textOf(clientDraftTree).includes('page.apply.unsaved')) throw new Error('source draft was not cleared after branch creation')
const clientDraftResult = await call('state', {})
const clientDraftSourceState = clientDraftResult.value.profiles.find((entry) => entry.id === 'draft-src')
const clientDraftBranchState = clientDraftResult.value.profiles.find((entry) => entry.id === 'draft-src-1')
if (!clientDraftSourceState || !clientDraftBranchState) throw new Error('draft branch was not created: ' + clientDraftResult.value.profiles.map((entry) => entry.id).join(','))
if (clientDraftSourceState.sections.names.includes(clientDraftEntry) !== clientDraftWasOn) throw new Error('source draft was not applied: ' + JSON.stringify(clientDraftSourceState.sections))
if (clientDraftBranchState.parentId !== 'draft-src') throw new Error('draft branch parentId is wrong: ' + clientDraftBranchState.parentId)
if (clientDraftBranchState.sections.names.includes(clientDraftEntry) !== clientDraftSourceState.sections.names.includes(clientDraftEntry)) throw new Error('draft branch did not inherit the applied toggle')
page.unmount()
if (!(await call('delete-profile', { id: 'draft-src' })).ok) throw new Error('draft branch cleanup failed')
console.log('CLIENT BRANCH DRAFT OK', clientDraftEntry)

// Re-stage session-test under the toolset profile so the session view has a
// capture whose profile matches the selected draft. The host resolves tools and
// assembles the prompt before agent/pre-step, so the test follows that order.
await call('set-session', { session: 'session-test', profile: 'toolset' })
const stepToolSet = { view: () => new Map([['run_code', {}], ['pwsh', {}]]) }
await waterfall(assembly, { ...context, toolSet: stepToolSet }, async () => assembly)
await pre({ step: 30, messages: [], modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({
  kind: 'enter',
  messages: [{ source: { kind: 'runtime-context' }, content: 'step 30 context' }],
}))
const stagedState = await call('state', { session: 'session-test' })
const stagedConditional = stagedState.value.capture.tools.find((row) => row.name === 'conditional_tool')
if (!stagedConditional || stagedConditional.on !== false || stagedConditional.present !== true || stagedConditional.blocked !== false) {
  throw new Error('conditional tool was not marked not-included: ' + JSON.stringify(stagedConditional))
}

// The conversation-view tab shows the live session's own capture: rows the
// session sent, rows the profile disabled, and global entries it never had.
const sessionView = mount(sessionViewComponent, { sessionId: 'session-test' })
await settle()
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

const chip = mount(chipComponent, { sessionId: 'session-test' })
await settle()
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
chip.unmount()
console.log('RENDER INTERACTION OK', JSON.stringify({ slots: registrations.map((entry) => entry.name) }))

// --- branch inheritance: parent enabled/modified entries sync, branch owns only parent-disabled ---
const inheritanceState = await call('state', {})
const rootBefore = inheritanceState.value.profiles.find((entry) => entry.id === 'profile-1')
const branchBefore = inheritanceState.value.profiles.find((entry) => entry.id === 'profile-1-1')
if (!rootBefore || !branchBefore) throw new Error('inheritance fixtures missing')
if (!rootBefore.sections.names.includes('tool:read')) throw new Error('parent fixture no longer disables tool:read')
const branchEdit = {
  ...branchBefore,
  label: 'branch own',
  sections: { mode: 'all', names: [], replace: { 'harness:identity': 'branch override', 'tool:read': 'branch read' } },
  skills: { mode: 'all', names: [], replace: {} },
  own: { sections: ['tool:read'], contexts: [], skills: ['office'], tools: [] },
}
const branchSaved = await call('save-profile', { profile: branchEdit })
if (!branchSaved.ok) throw new Error('branch own save failed: ' + JSON.stringify(branchSaved.error))
const afterBranchEdit = await call('state', {})
const branchOwned = afterBranchEdit.value.profiles.find((entry) => entry.id === 'profile-1-1')
if (!branchOwned) throw new Error('branch profile lost')
if (branchOwned.sections.names.includes('tool:read')) throw new Error('branch could not enable a parent-disabled section')
if (branchOwned.sections.replace['tool:read'] !== 'branch read') throw new Error('branch replacement on a parent-disabled section was lost')
if (branchOwned.sections.replace['harness:identity'] !== 'You are Codex.') throw new Error('branch overrode a parent-modified section: ' + branchOwned.sections.replace['harness:identity'])
if (branchOwned.skills.names.includes('office')) throw new Error('branch could not enable a parent-disabled skill')
const rootEdit = {
  ...rootBefore,
  sections: { mode: 'except', names: ['tool:read', 'harness:source'], replace: { 'harness:identity': 'Parent v2' } },
}
await call('save-profile', { profile: rootEdit })
const afterParentEdit = await call('state', {})
const branchSynced = afterParentEdit.value.profiles.find((entry) => entry.id === 'profile-1-1')
if (!branchSynced) throw new Error('branch profile lost after parent edit')
if (!branchSynced.sections.names.includes('harness:source')) throw new Error('newly disabled parent section did not sync to the branch')
if (branchSynced.sections.names.includes('tool:read')) throw new Error('branch-owned section was not preserved')
if (branchSynced.sections.replace['harness:identity'] !== 'Parent v2') throw new Error('parent replacement did not sync to the branch')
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
if (branchDropped.sections.replace['tool:read'] !== undefined) throw new Error('branch replacement survived a parent-controlled section')
if (branchDropped.own.sections.includes('tool:read')) throw new Error('branch ownership survived a parent-controlled section')
if (branchDropped.sections.replace['harness:identity'] !== 'Parent v3') throw new Error('latest parent replacement did not sync')
console.log('BRANCH INHERITANCE OK', JSON.stringify({ sections: branchDropped.sections, skills: branchDropped.skills, own: branchDropped.own }))

// Disabling the same entry again must not resurrect the ownership the branch
// already lost when the parent re-enabled it. The stored delta is cleaned on
// the parent write, not just filtered when the snapshot is rendered.
const rootDisabledAgain = {
  ...rootBefore,
  sections: { mode: 'except', names: ['tool:read'], replace: { 'harness:identity': 'Parent v4' } },
}
await call('save-profile', { profile: rootDisabledAgain })
const afterSecondDisable = await call('state', {})
const branchSecond = afterSecondDisable.value.profiles.find((entry) => entry.id === 'profile-1-1')
if (!branchSecond) throw new Error('branch lost after second parent disable')
if (branchSecond.sections.replace['tool:read'] !== undefined) throw new Error('stale branch replacement resurrected')
if (branchSecond.own.sections.includes('tool:read')) throw new Error('stale branch ownership resurrected')
const persistedBranch = JSON.parse(readFileSync(testHome + '/storages/context-presets/state.json', 'utf8')).profiles['profile-1-1']
if (persistedBranch.sections.replace['tool:read'] !== undefined || persistedBranch.own.sections.includes('tool:read')) {
  throw new Error('stale branch state was not cleaned on disk')
}
const branchReload = makeHostCtx()
apply(branchReload.ctx)
const reloadedBranchState = await branchReload.call('state', {})
const reloadedBranch = reloadedBranchState.value.profiles.find((entry) => entry.id === 'profile-1-1')
if (!reloadedBranch || reloadedBranch.sections.replace['tool:read'] !== undefined || reloadedBranch.own.sections.includes('tool:read')) {
  throw new Error('branch ownership changed across a reload')
}
console.log('BRANCH OWNERSHIP PERSIST OK')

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
if (!draftBranchState.sections.names.includes('harness:source')) throw new Error('new branch did not inherit the parent draft: ' + JSON.stringify(draftBranchState.sections))
if (draftBranchState.sections.replace['harness:identity'] !== 'Parent draft') throw new Error('new branch did not inherit the draft replacement')
if (draftBranchState.own.sections.length !== 0) throw new Error('new branch owned a parent-controlled entry')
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
  let mountedHost = null
  const hostCtx = {
    on() { return () => {} },
    get(name) { if (name === 'skills') return { list: async () => [] }; return undefined },
    systemPrompt: { layers: { merge: () => new Map() }, assemble: async () => ({ sections: [], contexts: [], variables: {} }) },
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    inject(deps, callback) {
      callback({
        tools: { schemas: () => [], definitions: () => [], restrict: () => () => {} },
        skills: { register: () => () => {} },
        connection: { admit: () => ({ peer: { principal: { kind: 'owner' } } }), requestRejection: () => undefined },
        webServer: { register(definition) { mountedHost = definition; return () => {} } },
        effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
      })
    },
    tools: { schemas: () => [], definitions: () => [], restrict: () => () => {} },
  }
  const callOn = async (method, payload) => {
    const body = Buffer.from(JSON.stringify({ type: 'client-request', rpcId: 'r', method, payload }))
    const req = { method: 'POST', url: '/context-presets-rpc/' + method, headers: { 'content-type': 'application/json' }, [Symbol.asyncIterator]: async function* () { yield body } }
    let text = ''
    const res = { writeHead() {}, end(value) { text = value === undefined ? '' : String(value) } }
    await mountedHost.handler(req, res)
    return JSON.parse(text).result
  }
  return { ctx: hostCtx, call: callOn }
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
await new Promise((resolve) => setTimeout(resolve, 80))
const migratedDoc = JSON.parse(readFileSync(stateFile, 'utf8'))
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
await new Promise((resolve) => setTimeout(resolve, 80))
const legacyRootDoc = JSON.parse(readFileSync(stateFile, 'utf8'))
if (legacyRootDoc.version !== 6) throw new Error('legacy root state was not migrated')
if (legacyRootDoc.profiles['codex-2'].parentId !== null) throw new Error('migrated legacy root lost its explicit root edge')
if (legacyRootDoc.profiles['codex-2'].sections.replace['harness:identity'] !== 'copy text') throw new Error('migrated legacy root config was rewritten')
console.log('LEGACY ROOT ID OK', JSON.stringify({ parentId: legacyCopy.parentId }))

// --- v4 full branch configs are still reduced to an own delta -------------------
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
if (!v4Branch.own.sections.includes('X')) throw new Error('v4 branch own delta was not derived: ' + JSON.stringify(v4Branch.own))
if (v4Branch.sections.replace.Y !== 'parent text') throw new Error('v4 branch kept a parent-controlled replacement')
// A 0.3-style save (no own marker) must stay a root even though "p-2" looks
// like a child of "p".
const legacySave = { ...profile, id: 'p-2', label: 'Legacy save' }
const legacySaved = await v4Host.call('save-profile', { profile: legacySave })
if (!legacySaved.ok) throw new Error('legacy-style save failed: ' + JSON.stringify(legacySaved.error))
const legacySavedProfile = legacySaved.value.profiles.find((entry) => entry.id === 'p-2')
if (!legacySavedProfile || legacySavedProfile.parentId !== null) throw new Error('legacy-style root was attached to a branch: ' + JSON.stringify(legacySavedProfile && legacySavedProfile.parentId))
await new Promise((resolve) => setTimeout(resolve, 80))
const legacySavedDoc = JSON.parse(readFileSync(stateFile, 'utf8'))
if (legacySavedDoc.profiles['p-2'].parentId !== null) throw new Error('legacy-style root edge was not persisted')
console.log('V4 BRANCH MIGRATION OK', JSON.stringify({ own: v4Branch.own.sections, parentId: v4Branch.parentId }))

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
await new Promise((resolve) => setTimeout(resolve, 80))
const migratedFromLegacy = JSON.parse(readFileSync(stateFile, 'utf8'))
if (migratedFromLegacy.version !== 6 || !migratedFromLegacy.profiles.legacy) throw new Error('legacy state was not migrated to storages/context-presets')
if (migratedFromLegacy.bindings[0].workspace !== 'C:/tmp') throw new Error('legacy state bindings were lost during migration')
const legacyDelete = await legacyHost.call('delete-profile', { id: 'legacy' })
if (legacyDelete.ok !== false) throw new Error('deleting the only remaining profile tree was allowed')
console.log('LEGACY STORAGE MIGRATION OK', JSON.stringify(migratedFromLegacy.bindings))




// --- a corrupt primary state is never replaced by defaults -----------------------
const corruptText = '{ "version": 5, "profiles": '
writeFileSync(stateFile, corruptText)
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
writeFileSync(testHome + '/context-presets/state.json', corruptText)
const corruptLegacyHost = makeHostCtx()
apply(corruptLegacyHost.ctx)
await new Promise((resolve) => setTimeout(resolve, 80))
if (existsSync(stateFile)) throw new Error('corrupt legacy state produced a default primary')
if (readFileSync(testHome + '/context-presets/state.json', 'utf8') !== corruptText) throw new Error('corrupt legacy state was renamed or rewritten')
console.log('CORRUPT LEGACY GUARD OK')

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
await new Promise((resolve) => setTimeout(resolve, 80))
const capacityFile = JSON.parse(readFileSync(stateFile, 'utf8'))
if (capacityFile.bindings.length !== 201) throw new Error('v3 bindings truncated on persist: ' + capacityFile.bindings.length)
console.log('BINDING MIGRATION CAPACITY OK', capacityFile.bindings.length)

// --- a normal edit over the cap is rejected, not silently truncated ------------
const overCapacity = await capacityHost.call('apply', {
  format: 'unified',
  bindings: Array.from({ length: 401 }, (_, index) => ({ id: 'over-' + index, model: 'm' + index, profile: 'p' })),
})
if (overCapacity.ok !== false || !/too many bindings/.test(overCapacity.error.message)) throw new Error('over-cap binding edit was not rejected: ' + JSON.stringify(overCapacity))
if (JSON.parse(readFileSync(stateFile, 'utf8')).bindings.length !== 201) throw new Error('over-cap edit changed the persisted table')
console.log('BINDING CAPACITY GUARD OK')

// --- an old client that sends both arrays keeps both halves --------------------
await capacityHost.call('apply', {
  format: 'unified',
  bindings: [
    { id: 'seed-w', workspace: '/seed', model: '', profile: 'p' },
    { id: 'seed-m', workspace: '', model: 'seed-model', profile: 'p' },
  ],
})
const dualApply = await capacityHost.call('apply', {
  workspaceBindings: [{ id: 'legacy-w', path: '/legacy', profile: 'p' }],
  bindings: [{ id: 'legacy-m', model: 'legacy-model', profile: 'p' }],
})
if (!dualApply.ok) throw new Error('dual legacy apply failed: ' + JSON.stringify(dualApply.error))
const dualIds = dualApply.value.bindings.map((row) => row.id)
if (!dualIds.includes('legacy-w') || !dualIds.includes('legacy-m')) throw new Error('dual legacy apply lost a half: ' + JSON.stringify(dualIds))
if (dualIds.includes('seed-w') || dualIds.includes('seed-m')) throw new Error('dual legacy apply kept replaced rows: ' + JSON.stringify(dualIds))
console.log('LEGACY DUAL ARRAY OK', JSON.stringify(dualIds))

// --- createOnly rejects a second browser that chose the same id ----------------
const createProfile = { id: 'race', label: 'Race', sections: { mode: 'all', names: [], replace: {} }, contexts: { mode: 'all', names: [], replace: {} }, skills: { mode: 'all', names: [], replace: {} }, tools: { mode: 'all', names: [], replace: {} }, prompt: { prefix: '', suffix: '' } }
const firstCreate = await capacityHost.call('save-profile', { profile: createProfile, createOnly: true })
if (!firstCreate.ok) throw new Error('first create failed: ' + JSON.stringify(firstCreate.error))
const secondCreate = await capacityHost.call('save-profile', { profile: { ...createProfile, label: 'Race 2' }, createOnly: true })
if (secondCreate.ok !== false || !/already exists/.test(secondCreate.error.message)) throw new Error('createOnly did not reject a duplicate id: ' + JSON.stringify(secondCreate))
if (JSON.parse(readFileSync(stateFile, 'utf8')).profiles.race.label !== 'Race') throw new Error('createOnly overwrote the first profile')
console.log('CREATE ONLY OK')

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
  let mountedHost = null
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
      if (name === 'sessionProjections') return { snapshot: () => ({ values: { modelSelection: { pending: null, lastUsed: null } } }) }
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
              modernRpc = { channel, handler }
              return () => Promise.resolve()
            },
          },
          admit() { throw new Error('connection.rpc.handle path must not call admit') },
        },
        webServer: { register(definition) { mountedHost = definition; return () => {} } },
        effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
      })
    },
  }
  const callOn = async (method, payload) => {
    if (modernRpc === null) throw new Error('modern Host did not register the RPC channel')
    if (modernRpc.channel !== '/context-presets-rpc') throw new Error('modern RPC channel wrong: ' + modernRpc.channel)
    if (mountedHost !== null) throw new Error('modern Host fell back to the manual webServer route')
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
if (modernHost.restrictedTools.includes('run_code')) throw new Error('0.3 restrict() kept reserved run_code after retry')
if (!modernHost.restrictAttempts.some((list) => list.includes('run_code'))) throw new Error('0.3 run_code restriction path not exercised')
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
const modernError = await modernHost.call('save-profile', { profile: { id: 'bad id', label: 'x' } })
if (modernError.ok !== false || modernError.error.code !== 'context-presets/error' || typeof modernError.error.message !== 'string') {
  throw new Error('0.3 rpc.handle error result malformed: ' + JSON.stringify(modernError))
}
console.log('MODERN HOST COMPAT OK', JSON.stringify({
  sections: modernSections.map((row) => row.name),
  tools: modernToolRows.map((row) => [row.name, row.origin]),
  restricted: modernHost.restrictedTools,
}))

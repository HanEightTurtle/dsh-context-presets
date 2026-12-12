// Offline smoke test: fake cordis context + fake web request/reply.
// Isolated data home so a real user's profiles are never touched.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const testHome = fileURLToPath(new URL('./.test-home', import.meta.url))
process.env.DSH_HOME = testHome
// Keep the catalog debounce short so the persistence assertions stay fast.
process.env.DSH_CONTEXT_PRESETS_PERSIST_MS = '30'
rmSync(process.env.DSH_HOME, { recursive: true, force: true })
mkdirSync(testHome + '/context-presets', { recursive: true })
// A catalog left by a previous run, in the shipped format (version 1).
writeFileSync(testHome + '/context-presets/catalog.json', JSON.stringify({
  version: 1, at: Date.now() - 1000, global: null,
  sessions: {
    'session-persisted': {
      id: 'persisted-capture', at: Date.now() - 1000, version: 1, scope: 'session', sessionId: 'session-persisted',
      profileId: null, provider: null, model: null, ptc: false,
      sections: [{ name: 'persisted:section', channel: 'sections', group: 'persisted', owner: 'host', origin: 'builtin', provider: 'host', chars: 6, tokens: 1, on: true, overridden: false, text: 'persisted', source: 'persisted' }],
      contexts: [], tools: [], skills: [], messages: [],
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
if (client.inject.length !== 4) throw new Error('client inject missing')

const registrations = []
let rpcHandler = async () => ({ ok: true, value: {} })
const slotCtx = {
  inject(deps, callback) { callback({ slots: this.slots, connection: this.connection }) },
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
}
client.apply(slotCtx)
if (registrations.length !== 4) throw new Error('slot registrations: ' + registrations.length)
console.log('SLOTS OK', JSON.stringify(registrations))

const { apply, version } = await import(new URL('./index.js', import.meta.url).href)
const packageJson = JSON.parse(readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8'))
if (packageJson.version !== version) throw new Error('package.json version ' + packageJson.version + ' != plugin version ' + version)
const handlers = new Map()
const on = (event, fn) => { const list = handlers.get(event) || []; list.push(fn); handlers.set(event, list); return () => {} }
const agents = new Map()
const restrictedSkills = []
const disposedFibers = []
const shadowedContexts = []
let mounted = null
let rejectNext = null
let schemaCalls = 0
let skillListCalls = 0
const ctx = {
  on,
  get(name) {
    if (name === 'skills') return { list: async () => { skillListCalls += 1; return [{ name: 'office', description: 'Create Office files', provider: 'dsh-office' }] } }
    if (name === 'agents') return { get: (id) => agents.get(id), list: () => [...agents.values()] }
    if (name === 'sessionProjections') return { snapshot: () => ({ values: { modelSelection: { pending: { provider: 'cpa', model: 'stale-default' }, lastUsed: null } } }) }
    return undefined
  },
  systemPrompt: {
    layers: { merge: () => new Map([['working-directory:current', { order: 10, required: true, text: 'cwd' }]]) },
    assemble: async (context = {}) => ({
      sections: context.scope
        ? [{ name: 'context:file-reference', text: 'files' }, { name: 'tools:sdk', text: 'sdk' }]
        : [{ name: 'harness:identity', text: 'global identity' }, { name: 'tools:sdk', text: 'sdk' }],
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
    schemas: (scope) => {
      schemaCalls += 1
      const list = [
        { name: 'run_code', description: 'run', parameters: { type: 'object' } },
        { name: 'pwsh', description: 'shell', parameters: { type: 'object' } },
        { name: 'conditional_tool', description: 'conditional', parameters: { type: 'object' } },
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
    on(event, fn) { const list = handlers.get('agent:' + event) || []; list.push(fn); handlers.set('agent:' + event, list); return () => {} },
    effect(fn) { fn(); return () => {} },
    inject(deps, callback) { callback({ tools: { definitions: () => [{ name: 'run_code' }, { name: 'pwsh' }, { name: 'conditional_tool' }], restrict: ({ deny }) => { const blocked = (deny || []).filter((name) => name === 'pwsh'); if (blocked.length > 0) throw new Error('tools.restrict() names unknown global tool "pwsh"; known global tools: run_code'); return () => {} } }, skills: { register: (skill) => { restrictedSkills.push(skill.name); return () => {} } }, systemPrompt: { layers: { merge: () => new Map([['working-directory:current', { order: 10, required: true, text: 'cwd' }], ['harness:source', { order: 30, required: false, text: 'source', interpolate: false }], ['app:web-surface', { order: 40, required: false, text: 'web' }]]) }, context: (entry) => { shadowedContexts.push(entry); return () => {} } } }); return { dispose: async () => { disposedFibers.push(deps.join('+')) } } },
  },
}
agents.set('session-test', agent)
// A second live workspace contributes a skill the global catalog cannot see.
const otherAgent = { session: { id: 'session-other', header: { cwd: 'C:/other' } }, model: { current: () => ({ provider: 'cpa', model: 'deepseek-flash' }) }, ctx: { on() { return () => {} }, effect(fn) { fn(); return () => {} }, inject() { return { dispose: async () => {} } } } }
agents.set('session-other', otherAgent)
const baseSkillList = ctx.get('skills').list
ctx.get = (name) => {
  if (name === 'skills') return { list: async (options = {}) => {
    skillListCalls += 1
    if (options.cwd === 'C:/other') return [{ name: 'dsh-doc', description: 'DeepSeek Harness docs', provider: 'dsh-doc' }]
    return [{ name: 'office', description: 'Create Office files', provider: 'dsh-office' }]
  } }
  if (name === 'agents') return { get: (id) => agents.get(id), list: () => [...agents.values()] }
  if (name === 'workspaceRegistry') return {
    list: () => [
      { id: 'w-alpha', path: 'C:/workspace-alpha', title: 'Alpha' },
      { id: 'w-beta', path: 'C:/workspace-beta', title: 'Beta' },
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
console.log('INVENTORY OK', JSON.stringify({ sections: inventorySections, skills: inventorySkills }))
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
const entry = await call('entry-text', { session: 'session-test', channel: 'sections', name: 'tools:sdk' })
if (!entry.value || !entry.value.text.startsWith('SDK BLOCK')) throw new Error('entry-text missing')
const fromDisk = await call('state', { session: 'session-persisted' })
if (!fromDisk.value || !fromDisk.value.capture) throw new Error('catalog v1 lost the session capture')
if (fromDisk.value.capture.id !== 'persisted-capture') throw new Error('catalog v1 capture not loaded: ' + fromDisk.value.capture.id)
if (fromDisk.value.capture.stale !== true) throw new Error('capture read from disk should be marked stale')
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
const bound = await call('apply', { bindings: [{ id: 'b1', provider: 'cpa', model: 'deepseek-flash', profile: 'codex' }, { id: 'b2', model: 'gpt-6.2-*', profile: 'codex' }] })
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
    inject(deps, callback) { callback({ tools: { definitions: () => [{ name: 'run_code' }, { name: 'pwsh' }, { name: 'conditional_tool' }], restrict: ({ deny }) => { const blocked = (deny || []).filter((name) => name === 'pwsh'); if (blocked.length > 0) throw new Error('tools.restrict() names unknown global tool "pwsh"; known global tools: run_code'); return () => {} } }, skills: { register: (skill) => { restrictedSkills.push(skill.name); return () => {} } }, systemPrompt: { layers: { merge: () => new Map([['working-directory:current', { order: 10, required: true, text: 'cwd' }], ['harness:source', { order: 30, required: false, text: 'source', interpolate: false }], ['app:web-surface', { order: 40, required: false, text: 'web' }]]) }, context: (entry) => { shadowedContexts.push(entry); return () => {} } } }); return { dispose: async () => { disposedFibers.push(deps.join('+')) } } },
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
const stateFileEarly = testHome + '/context-presets/state.json'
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
const wsFile = JSON.parse(readFileSync(testHome + '/context-presets/state.json', 'utf8'))
if (!Array.isArray(wsFile.workspaceBindings) || wsFile.workspaceBindings[0].path !== 'C:/workspace-alpha') {
  throw new Error('workspace binding did not normalize/persist: ' + JSON.stringify(wsFile.workspaceBindings))
}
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

// --- subagent sessions keep their own composition -------------------------------
const subSession = { id: 'session-sub', header: { origin: 'subagent', parentSession: 'session-test' }, surface: { nodes: [] }, eventAt: () => undefined }
const subAgent = {
  session: subSession,
  model: { current: () => ({ provider: 'cpa', model: 'deepseek-flash' }) },
  ctx: { on() { return () => {} }, effect(fn) { fn(); return () => {} }, inject() { return { dispose: async () => {} } } },
}
for (const fn of handlers.get('agent/created') || []) await fn({ agent: subAgent, source: 'startup' })
const subContext = { agent: subAgent, scope: subAgent, modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }
const subOut = await waterfall(assembly, subContext, async () => assembly)
if (subOut !== assembly) throw new Error('subagent assembly was modified')
if (JSON.parse(readFileSync(stateFileEarly, 'utf8')).sessions['session-sub']) throw new Error('subagent took a session slot')
console.log('SUBAGENT SKIP OK')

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
  ],
}))
await new Promise((resolve) => setTimeout(resolve, 60))
const after = await call('state', { session: 'session-test' })
const cat = after.value.capture
if (!cat.messages || cat.messages.length < 2) throw new Error('messages not captured: ' + (cat.messages || []).length)
if (!cat.skills || cat.skills.length < 1) throw new Error('skills not captured')
if (cat.skills.find((skill) => skill.name === 'office').on !== false) throw new Error('skill toggle not reflected in capture')
if (restrictedSkills.indexOf('office') < 0) throw new Error('skill shadow not registered')
if (!cat.sections.every((row) => row.origin && row.provider)) throw new Error('origin missing')
console.log('MID OK', JSON.stringify({ messages: cat.messages.map((m) => m.name), skills: cat.skills.map((s) => s.name), group: cat.sections.map((s) => s.group) }))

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
const midCatalog = JSON.parse(readFileSync(testHome + '/context-presets/catalog.json', 'utf8'))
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
const rawCatalog = readFileSync(testHome + '/context-presets/catalog.json', 'utf8')
const rawCatalogBytes = Buffer.byteLength(rawCatalog, 'utf8')
if (rawCatalogBytes > 900000) throw new Error('catalog not bounded: ' + rawCatalogBytes + ' bytes')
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
await call('save-profile', { profile: contextOnly })
await call('set-session', { session: 'session-test', profile: 'ctx-only' })
const shadowsBefore = shadowedContexts.length
await pre({ step: 10, messages: [], modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: [] }))
const registered = shadowedContexts.slice(shadowsBefore)
if (!registered.some((entry) => entry.name === 'harness:source' && entry.text === '')) throw new Error('context-only profile did not register its shadow')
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
const batchedFile = JSON.parse(readFileSync(testHome + '/context-presets/state.json', 'utf8'))
if (!batchedFile.profiles['batched-a'] || !batchedFile.profiles['batched-b']) throw new Error('apply did not persist')
const badApply = await call('apply', { profiles: [{ id: 'bad id', label: 'x' }] })
if (badApply.ok !== false) throw new Error('apply accepted an invalid profile id')
// A rejected batch must not leak its already-validated entries into memory.
const atomicApply = await call('apply', { profiles: [{ ...profile, id: 'atomic-ok', label: 'Atomic' }, { id: 'bad id', label: 'x' }] })
if (atomicApply.ok !== false) throw new Error('partial apply was accepted')
const afterAtomic = await call('state', {})
if (afterAtomic.value.profiles.some((entry) => entry.id === 'atomic-ok')) throw new Error('partial apply leaked into memory')
if (JSON.parse(readFileSync(testHome + '/context-presets/state.json', 'utf8')).profiles['atomic-ok']) throw new Error('partial apply leaked to disk')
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

const previousDefault = (await call('state', {})).value.defaultProfile
const pageDefault = await call('set-default', { id: 'toolset' })
if (!pageDefault.ok) throw new Error('page default setup failed')
let page = mount(pageComponent, {})
await settle()
let tree = page.tree()
if (!textOf(tree).includes('harness:identity')) throw new Error('page did not render capture rows')
if (!textOf(tree).includes('page.tab.entries') || !textOf(tree).includes('page.tab.overview')) throw new Error('page tabs missing')
// The main page is the global catalog, not a session view.
if (textOf(tree).includes('page.subtitle.session') || textOf(tree).includes('page.subtitle.host')) throw new Error('main page leaked session info')
if (!textOf(tree).includes('page.subtitle.detail')) throw new Error('main page lost its global subtitle')
if (textOf(tree).includes('channel.messages')) throw new Error('main page still shows session injections')
if (textOf(tree).includes('origin.message')) throw new Error('main page still offers the session-injection origin')
// A global catalog knows which tools are registered, not which ones a session
// actually receives: a profile toggle must not be called ineffective there.
if (textOf(tree).includes('entries.badge.ineffective')) throw new Error('global capture claimed an ineffective toggle')

const workspacesTab = findAll(tree, (node) => node.type === 'button' && textOf(node) === 'page.tab.workspaces')[0]
if (!workspacesTab) throw new Error('workspace bindings tab missing')
workspacesTab.props.onClick()
await settle()
tree = page.tree()
if (!textOf(tree).includes('workspaceBindings.heading')) throw new Error('workspace bindings panel did not render')
if (!textOf(tree).includes('workspaceBindings.hint')) throw new Error('workspace bindings hint missing')
if (!textOf(tree).includes('Alpha') || !textOf(tree).includes('Beta')) throw new Error('known workspaces missing from the picker')
const workspaceInputs = findAll(tree, (node) => node.type === 'input' && node.props.value === 'C:/workspace-beta')
if (workspaceInputs.length === 0) throw new Error('workspace binding row missing')
if (!textOf(tree).includes('page.tab.bindings')) throw new Error('model bindings tab missing')
const backToEntries = findAll(tree, (node) => node.type === 'button' && textOf(node) === 'page.tab.entries')[0]
backToEntries.props.onClick()
await settle()
tree = page.tree()

const groupLabels = (value) => findAll(value, (node) => node.props && node.props.className === 'cp-group-head').map((node) => textOf(node))
const orderBefore = groupLabels(tree)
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

// Re-stage session-test under the toolset profile so the session view has a
// capture whose profile matches the selected draft.
await call('set-session', { session: 'session-test', profile: 'toolset' })
await pre({ step: 30, messages: [], modelSelection: { provider: 'cpa', model: 'deepseek-flash' } }, async () => ({ kind: 'enter', messages: [] }))
const stepToolSet = { view: () => new Map([['run_code', {}], ['pwsh', {}]]) }
await waterfall(assembly, { ...context, toolSet: stepToolSet }, async () => assembly)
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
if (!textOf(tree).includes('sessionView.status.on')) throw new Error('session view lost enabled rows')
if (!textOf(tree).includes('sessionView.status.off')) throw new Error('session view lost disabled rows')
if (!textOf(tree).includes('sessionView.status.absent')) throw new Error('session view lost not-included rows')
if (!textOf(tree).includes('channel.messages')) throw new Error('session view lost the session-injection channel')
if (!textOf(tree).includes('origin.message')) throw new Error('session view lost the session-injection origin')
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
const stateFile = testHome + '/context-presets/state.json'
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

// --- a v1 document is migrated to profile-name references --------------------
writeFileSync(stateFile, JSON.stringify({
  version: 1,
  defaultProfile: 'default',
  profiles: { default: { id: 'default', label: 'Default' } },
  bindings: [],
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
if (!migratedState.ok) throw new Error('v1 migration state failed')
await new Promise((resolve) => setTimeout(resolve, 80))
const migratedDoc = JSON.parse(readFileSync(stateFile, 'utf8'))
if (migratedDoc.version !== 3) throw new Error('v1 state was not migrated: ' + migratedDoc.version)
if (migratedDoc.sessions['session-old'] && migratedDoc.sessions['session-old'].snapshot) throw new Error('v1 snapshot survived migration')
if (!Array.isArray(migratedDoc.workspaceBindings)) throw new Error('migrated state lacks workspaceBindings')
console.log('STATE MIGRATION OK', JSON.stringify({ version: migratedDoc.version, session: migratedDoc.sessions['session-old'] }))

// --- a newer state format is never overwritten -----------------------------------
writeFileSync(stateFile, JSON.stringify({ version: 4, defaultProfile: 'future', profiles: { future: { id: 'future', label: 'Future' } }, bindings: [], workspaceBindings: [], sessions: {} }))
const third = makeHostCtx()
apply(third.ctx)
const thirdState = await third.call('state', {})
if (!thirdState.ok || thirdState.value.profiles.length !== 1 || thirdState.value.profiles[0].id !== 'default') throw new Error('newer state document was loaded')
const refused = await third.call('save-profile', { profile: { id: 'nope', label: 'Nope', sections: { mode: 'all' }, contexts: { mode: 'all' }, skills: { mode: 'all' }, tools: { mode: 'all' } } })
if (refused.ok !== false) throw new Error('newer state document was overwritten')
if (JSON.parse(readFileSync(stateFile, 'utf8')).version !== 4) throw new Error('newer state document was replaced')
console.log('STATE VERSION GUARD OK')




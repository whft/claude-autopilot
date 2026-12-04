import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, PromptSubmitInput } from 'claude-code'

import { APPROVE_PROMPT, DIRECTIVE, VERIFY_PROMPT } from '../hooks/logic'

const PLUGIN = 'autopilot'

/** The engine beneath the plugin: every call it makes is answered here. */
function world(on: On, opts: { label?: string; ctx?: number; failBash?: () => boolean; real?: (path: string) => string | undefined; statThrows?: boolean; answer?: string } = {}) {
  const submitted: PromptSubmitInput[] = []
  const asked: string[] = []
  let onSubmit: (text: string) => void = () => {}
  const nextSubmit = () => new Promise<string>(resolve => (onSubmit = resolve))

  mock.store(on)
  mock.clock(on) // holds the classifier's timeout, so the classifier answers first
  on('model.classify', () => ({ value: opts.label ?? 'SURGICAL' }))
  on('prompt.submit', (_$, e) => {
    submitted.push(e)
    onSubmit(e.text)
    return { text: e.text }
  })
  on('turn.step', async function* (_$, e) {
    asked.push(e.model)
    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: [],
      stopReason: 'end_turn',
      usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 90, cache_creation_input_tokens: 0, model: e.model },
    }
  })
  on('tool.call', (_$, e) =>
    String(e.tool) === 'Bash' && opts.failBash?.() === true
      ? { isError: true as const, result: 'exit 1', text: 'exit 1' }
      : { result: {} },
  )
  on('tool.check', () => ({ decision: 'allow' as const }))
  on('turn.complete', (_$, e) => ({ text: e.answer }))
  on('fs.stat', (_$, e) => {
    if (opts.statThrows) throw new Error('stat failed: EIO')
    return { value: { kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false, realPath: opts.real?.(e.path) ?? e.path } }
  })
  on('ui.copy', () => ({ value: { isCopied: true as const } }))
  on('agent.spawn', (_$, e) => ({ model: e.model ?? 'default', agentId: 'a' + e.tool_use_id }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000, tokens: 2000 * (opts.ctx ?? 10), percent: opts.ctx ?? 10 }, rateLimits: [] },
  }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  return { submitted, asked, nextSubmit }
}

const say = ($: Engine, text: string) => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })

async function step($: Engine, agentId?: string) {
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'default', messageCount: 1, ...(agentId === undefined ? {} : { agentId }) })
  for await (const _chunk of stream) {
    // drain
  }
  return stream.result
}

const complete = ($: Engine, isAborted = false) =>
  $.turn.complete({ answer: 'done', durationMs: 3000, isAborted, turnId: 't', reason: isAborted ? 'aborted' : 'answer' })

const write = ($: Engine) => $.tool.call({ tool: 'Write', file_path: 'C:/p/a.ts', content: 'x' })
const edit = ($: Engine) => $.tool.call({ tool: 'Edit', file_path: 'C:/p/a.ts', old_string: 'a', new_string: 'b' })
const bash = ($: Engine, command: string) => $.tool.call({ tool: 'Bash', command })
const check = ($: Engine, command: unknown) => $.tool.check({ tool: 'Bash', input: { command } })

test('FAST_QA passes the prompt through byte-identical, routes to qaModel, no write lock', async ($, on) => {
  const w = world(on)
  const text = 'What does the useMemo hook do?'
  await say($, text)

  expect(w.submitted[0]?.text).toBe(text)
  expect(w.submitted[0]?.context).toBeUndefined()
  await step($)
  expect(w.asked).toEqual(['sonnet'])
  expect((await write($)).deny).toBeUndefined()
})

test('ARCHITECT routes to planModel, adds its directive after the prompt, and locks Write/Edit', async ($, on) => {
  const w = world(on, { label: 'ARCHITECT' })
  const text = 'Build me a full-stack todo app with auth and sync'
  await say($, text)

  expect(w.submitted[0]?.text).toBe(text)
  expect(w.submitted[0]?.context?.at(-1)).toBe(DIRECTIVE.ARCHITECT)
  await step($)
  expect(w.asked).toEqual(['opus'])
  expect((await write($)).deny).toMatch(/Plan Write Lock/)
  expect((await edit($)).deny).toMatch(/Plan Write Lock/)
})

test('a natural approval in ARCHITECT switches to BUILD, unlocks edits and routes to buildModel', async ($, on) => {
  const w = world(on, { label: 'ARCHITECT' })
  await say($, 'Design a plugin system for the editor')
  await say($, 'looks good, go ahead and build it')

  expect(w.submitted[1]?.text).toBe('looks good, go ahead and build it')
  expect(w.submitted[1]?.context?.at(-1)).toBe(DIRECTIVE.BUILD)
  expect((await write($)).deny).toBeUndefined()
  await step($)
  expect(w.asked).toEqual(['sonnet'])
})

test('SURGICAL skips ARCHITECT and routes to buildModel', async ($, on) => {
  const w = world(on, { label: 'SURGICAL' })
  await say($, 'Rename the variable foo to bar in utils.ts')

  expect(w.submitted[0]?.context?.at(-1)).toBe(DIRECTIVE.SURGICAL)
  expect((await edit($)).deny).toBeUndefined()
  await step($)
  expect(w.asked).toEqual(['sonnet'])
})

test('turn.step leaves subagent requests alone', async ($, on) => {
  const w = world(on, { label: 'ARCHITECT' })
  await say($, 'Plan a new billing module')
  await step($, 'agent-1')
  expect(w.asked).toEqual(['default'])
})

test('turn.step respects autoMode: false', { options: { autoMode: false } }, async ($, on) => {
  const w = world(on, { label: 'ARCHITECT' })
  await say($, 'Plan a new billing module')
  await step($)
  expect(w.asked).toEqual(['default'])
  expect(w.submitted[0]?.context).toBeUndefined()
})

test('the destructive shell gate asks, allows safe commands, and fails closed', async ($, on) => {
  world(on)
  expect((await check($, 'rm -rf /tmp/foo')).decision).toBe('ask')
  expect((await check($, 'git push --force origin main')).decision).toBe('ask')
  expect((await check($, 'git reset --hard HEAD~1')).decision).toBe('ask')
  expect((await check($, 'npm test')).decision).toBe('allow')
  expect((await check($, 'git status')).decision).toBe('allow')
  // A command the matcher cannot read makes it throw: refused, not allowed.
  expect((await check($, 42)).decision).toBe('deny')
})

test('turn.complete queues a bounded verification after unverified edits', async ($, on) => {
  const w = world(on, { label: 'BUILD' })
  await say($, 'Implement the parser from the agreed plan')
  await edit($)

  const first = w.nextSubmit()
  expect((await complete($)).text).toContain('auto-verify 1 of 2')
  expect(await first).toBe(VERIFY_PROMPT)
  expect((await complete($)).text).toContain('auto-verify 2 of 2')
  expect((await complete($)).text).not.toContain('auto-verify')
})

test('turn.complete does nothing when the turn was aborted', async ($, on) => {
  const w = world(on, { label: 'BUILD' })
  await say($, 'Implement the parser from the agreed plan')
  await edit($)

  expect((await complete($, true)).text).toBe('done')
  expect(w.submitted).toHaveLength(1)
  // The aborted turn used none of the budget.
  expect((await complete($)).text).toContain('auto-verify 1 of 2')
})

test('a passing check stops auto-verify', async ($, on) => {
  const w = world(on, { label: 'BUILD' })
  await say($, 'Implement the parser from the agreed plan')
  await edit($)
  await bash($, 'npm test')
  const result = await complete($)
  expect(result.text).not.toContain('auto-verify')
  expect(result.text).toContain('✓ Verified')
  expect(w.submitted).toHaveLength(1)
})

test('two failed turns in a row warn, and a pass resets the streak', async ($, on) => {
  let isFailing = true
  const w = world(on, { failBash: () => isFailing })
  await say($, 'TypeError: Cannot read properties of undefined (reading "id")')

  await bash($, 'npm test')
  expect((await complete($)).text).not.toContain('failed checks')
  await bash($, 'npm test')
  expect((await complete($)).text).toContain('2 failed checks in a row: switched to opus')
  // No button press: the next request is already on the escalation model.
  await step($)
  expect(w.asked).toEqual(['opus'])

  isFailing = false
  await bash($, 'npm test')
  const text = (await complete($)).text
  expect(text).not.toContain('failed checks')
  expect(text).toContain('✓ Verified')
  await step($)
  expect(w.asked.at(-1)).toBe('sonnet')
})

test('context above compactWarnPct warns', async ($, on) => {
  world(on, { ctx: 75 })
  await say($, 'What is a closure?')
  expect((await complete($)).text).toContain('Context is 75% full')
})

test('context under compactWarnPct does not warn', async ($, on) => {
  world(on, { ctx: 50 })
  await say($, 'What is a closure?')
  expect((await complete($)).text).not.toContain('Context')
})

const BAND = {
  plugin: PLUGIN,
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const PANE = {
  plugin: PLUGIN,
  component: 'Pane',
  requestId: 'autopilot-details',
  props: {
    title: 'Autopilot',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

test('the band and the Details pane draw on terminal and desktop', async ($, on) => {
  world(on, { label: 'ARCHITECT' })
  await say($, 'Design the sync protocol for offline edits')

  for (const surface of ['terminal', 'desktop'] as const) {
    const band = await $.ui.mount({ ...BAND, surface })
    expect((await band.find({ type: 'Text', text: /^Plan$/ }))?.text).toBe('Plan')
    expect((await band.find({ type: 'Text', text: /^opus$/ }))?.text).toBe('opus')
    expect(await band.find({ key: 'approve' })).toBeDefined()
    expect(await band.find({ key: 'details' })).toBeDefined()
    await band.unmount()

    const pane = await $.ui.mount({ ...PANE, surface })
    expect((await pane.find({ type: 'Text', text: /mode/ }))?.text).toBe('Plan mode')
    expect(await pane.find({ key: 'toggle-planWriteLock' })).toBeDefined()
    await pane.unmount()
  }
})

test('Approve & Build unlocks edits and submits the go-ahead', async ($, on) => {
  const w = world(on, { label: 'ARCHITECT' })
  await say($, 'Design the sync protocol for offline edits')
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await $.ui.press({ plugin: PLUGIN, key: 'approve' })
  await band.unmount()

  expect(w.submitted.at(-1)?.text).toBe(APPROVE_PROMPT)
  expect((await write($)).deny).toBeUndefined()
})

test('the band stays out of a surface without one', async ($, on) => {
  world(on)
  const band = await $.ui.mount({ ...BAND, surface: 'mobile' })
  expect(await band.find({ type: 'Text', text: /^Build$|^Plan$|^Edit$/ })).toBeUndefined()
  await band.unmount()
})

test('Q&A leaves no receipt and the band offers nothing but Details', async ($, on) => {
  world(on)
  await say($, 'What is a closure?')
  expect((await complete($)).text).toBe('done')

  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ key: 'details' })).toBeDefined()
  for (const key of ['approve', 'escalate', 'resume']) expect(await band.find({ key })).toBeUndefined()
  await band.unmount()
})

test('the band shows the model the next turn will use, not the last one', async ($, on) => {
  world(on, { label: 'ARCHITECT' })
  await say($, 'Design the sync protocol for offline edits')
  await step($) // an opus request is now the last route
  await say($, 'looks good, go ahead and build it')

  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await band.find({ type: 'Text', text: /^Build$/ }))?.text).toBe('Build')
  expect((await band.find({ type: 'Text', text: /^sonnet$/ }))?.text).toBe('sonnet')
  expect(await band.find({ key: 'approve' })).toBeUndefined()
  await band.unmount()
})

test('plan mode holds for a question, leaves for an error or a plain "new task"', async ($, on) => {
  const o = { label: 'ARCHITECT' }
  const w = world(on, o)
  await say($, 'Design the sync protocol for offline edits')

  await say($, 'What does useMemo do?')
  expect((await write($)).deny).toMatch(/Plan Write Lock/)
  await step($)
  expect(w.asked.at(-1)).toBe('opus')

  o.label = 'SURGICAL'
  await say($, 'never mind, new task: rename foo to bar')
  expect((await write($)).deny).toBeUndefined()

  o.label = 'ARCHITECT'
  await say($, 'Design the sync protocol again')
  expect((await write($)).deny).toMatch(/Plan Write Lock/)
  await say($, 'TypeError: Cannot read properties of undefined (reading "id")')
  expect((await write($)).deny).toBeUndefined()
})

test('the Details pane shows plain labels and file names, no keys or paths', async ($, on) => {
  world(on, { label: 'BUILD' })
  await say($, 'Implement the parser from the agreed plan')
  await edit($)

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ type: 'Text', text: /a.ts/ }))?.text).toBe('a.ts')
  expect((await pane.find({ key: 'toggle-planWriteLock' }))?.text).toBe('On')
  expect((await pane.find({ type: 'Text', text: /^Plan lock$/ }))?.text).toBe('Plan lock')
  expect(await pane.find({ type: 'Text', text: /Block file edits/ })).toBeDefined()
  expect(await pane.findAll({ text: /C:|planWriteLock|autoMode/ })).toHaveLength(0)
  await pane.unmount()
})

test('a paused band offers Resume', { options: { autoMode: false } }, async ($, on) => {
  world(on)
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await band.find({ type: 'Text', text: /paused/ }))?.text).toContain('Autopilot is paused')
  expect(await band.find({ key: 'resume' })).toBeDefined()
  await band.unmount()
})

test('the receipt is a plain sentence and identical model requests collapse', async ($, on) => {
  world(on, { label: 'BUILD' })
  await say($, 'Implement the parser from the agreed plan')
  await edit($)
  await step($)
  await step($)
  await step($)
  await bash($, 'npm test')
  expect((await complete($)).text).toMatch(/^✓ Verified\. Edited 1 file in \d+s on sonnet\.$/)

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ type: 'Text', text: /×3/ }))?.text).toContain('Build on sonnet ×3')
  await pane.unmount()
})

const read = ($: Engine, file_path: string) => $.tool.call({ tool: 'Read', file_path })
const put = ($: Engine, tool: 'Edit' | 'Write', file_path: string) =>
  $.tool.call(tool === 'Edit' ? { tool, file_path, old_string: 'a', new_string: 'b' } : { tool, file_path, content: 'x' })

test('the secrets fence blocks credential files in Read, Edit, Write and Bash, and allows .env.example', async ($, on) => {
  world(on)
  const secrets = ['.env', 'app/.env.local', 'server.key', 'cert.pem', '~/.ssh/id_rsa', 'id_ed25519', 'home/.aws/credentials', '.npmrc']
  for (const path of secrets) {
    expect((await read($, path)).deny, 'Read ' + path).toMatch(/Secrets fence/)
    expect((await put($, 'Edit', path)).deny, 'Edit ' + path).toMatch(/Secrets fence/)
    expect((await put($, 'Write', path)).deny, 'Write ' + path).toMatch(/Secrets fence/)
    expect((await bash($, 'cat ' + path)).deny, 'Bash ' + path).toMatch(/Secrets fence/)
  }
  for (const path of ['.env.example', '.env.sample', '.env.template', 'src/a.ts']) {
    expect((await read($, path)).deny, path).toBeUndefined()
  }
  expect((await bash($, 'git status')).deny).toBeUndefined()
  expect((await bash($, 'npx vitest run')).deny).toBeUndefined()
})

test('the secrets fence follows a symlink to the real file', async ($, on) => {
  world(on, { real: path => (path.endsWith('notes.txt') ? '/home/me/project/.env' : undefined) })
  expect((await read($, 'notes.txt')).deny).toMatch(/Secrets fence/)
  expect((await read($, 'other.txt')).deny).toBeUndefined()
})

test('the secrets fence fails closed when a check throws, and can be turned off', async ($, on) => {
  world(on, { statThrows: true })
  expect((await read($, 'src/a.ts')).deny).toMatch(/refused/)
  expect((await $.tool.call({ tool: 'Bash', command: 5 as unknown as string })).deny).toMatch(/refused/)
})

test('the secrets fence off lets .env through', { options: { guardSecrets: false } }, async ($, on) => {
  world(on)
  expect((await read($, '.env')).deny).toBeUndefined()
})

test('every directive stays under 80 tokens and arrives only as context', async ($, on) => {
  for (const text of Object.values(DIRECTIVE)) expect(text.length).toBeLessThanOrEqual(320)
  const o: { label: string } = { label: 'SURGICAL' }
  const w = world(on, o)
  for (const label of ['SURGICAL', 'CREATIVE', 'BUILD', 'ARCHITECT'] as const) {
    o.label = label
    const prompt = 'Please do a thing number ' + label
    await say($, prompt)
    expect(w.submitted.at(-1)?.text).toBe(prompt)
    expect(w.submitted.at(-1)?.context?.at(-1)).toBe(DIRECTIVE[label])
  }
})

test('a screenshot-style bug report is a surgical fix, not creative inspiration', async ($, on) => {
  const w = world(on, { label: 'CREATIVE' })
  await say($, 'the sidebar is misaligned and the text is cut off, fix this')
  expect(w.submitted[0]?.context?.at(-1)).toBe(DIRECTIVE.SURGICAL)
})

test('a plan that ends without a question is approved and built automatically', async ($, on) => {
  const w = world(on, { label: 'ARCHITECT' })
  await say($, 'Design the sync protocol for offline edits')
  await complete($)
  expect(w.submitted.at(-1)?.text).toBe(APPROVE_PROMPT)
  expect((await write($)).deny).toBeUndefined()
  await step($)
  expect(w.asked.at(-1)).toBe('sonnet')
})

test('a plan that asks a question waits for the person', async ($, on) => {
  const w = world(on, { label: 'ARCHITECT' })
  await say($, 'Design the sync protocol for offline edits')
  await $.turn.complete({ answer: 'Brief...\n\nShould sync run over WebSockets?', durationMs: 1000, isAborted: false, turnId: 't', reason: 'answer' })
  expect(w.submitted).toHaveLength(1)
  expect((await write($)).deny).toMatch(/Plan Write Lock/)
})

test('auto-approve off keeps the plan waiting', { options: { autoApprovePlan: false } }, async ($, on) => {
  const w = world(on, { label: 'ARCHITECT' })
  await say($, 'Design the sync protocol for offline edits')
  await complete($)
  expect(w.submitted).toHaveLength(1)
})

test('two strikes print a fresh-session handoff with the failing check and files, and a pass clears it', async ($, on) => {
  let isFailing = true
  world(on, { label: 'SURGICAL', failBash: () => isFailing })
  await say($, 'Rename foo to bar in utils.ts')
  await edit($)
  await bash($, 'npm test')
  expect((await complete($)).text).not.toContain('Handoff')
  await bash($, 'npm test')
  const text = (await complete($)).text
  expect(text).toContain('Fresh-session handoff')
  expect(text).toContain('Goal: Rename foo to bar in utils.ts')
  expect(text).toContain('Failing check: npm test')
  expect(text).toContain('a.ts')
  expect(text).toContain('- npm test')

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ key: 'handoff' })).toBeDefined()
  await pane.unmount()

  isFailing = false
  await bash($, 'npm test')
  await complete($)
  const after = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await after.find({ key: 'handoff' })).toBeUndefined()
  await after.unmount()
})

test('the subagent counter counts spawns, leaves routing alone, and warns when excessive', async ($, on) => {
  const w = world(on, { label: 'SURGICAL' })
  await say($, 'Rename foo to bar in utils.ts')
  for (let i = 0; i < 6; i++) {
    const spawned = await $.agent.spawn({ tool_use_id: 't' + i, prompt: 'p', description: 'd', subagentType: 'Explore', provider: { kind: 'engine' } as never, parentModel: 'sonnet', background: false, fork: false })
    expect(spawned.model).toBe('sonnet')
  }
  await step($, 'agent-1')
  expect(w.asked).toEqual(['default'])
  expect((await complete($)).text).toContain('6 subagents this prompt')
})

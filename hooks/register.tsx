import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import type { Mode, Route, Toggles, Verify } from '../types'
import {
  APPROVE_PROMPT,
  DIRECTIVE,
  SECRET_DENY,
  MODES,
  MODE_COLOR,
  MODE_LABEL,
  TOGGLE_HELP,
  TOGGLE_LABEL,
  baseName,
  VERIFY_PROMPT,
  asMode,
  classifierText,
  destructiveReason,
  endsWithQuestion,
  groupRoutes,
  handoffText,
  isSecretPath,
  heuristicMode,
  isDowngrade,
  isUserOrigin,
  isVerifyCommand,
  modelFor,
  receiptLine,
  secretInCommand,
  shortModel,
} from './logic'

const mode = atom({ plugin: 'autopilot', key: 'mode' } as const, 'SURGICAL' as Mode)
const isEscalated = atom({ plugin: 'autopilot', key: 'isEscalated' } as const, false)
const edited = atom({ plugin: 'autopilot', key: 'edited' } as const, [] as string[])
const verify = atom({ plugin: 'autopilot', key: 'verify' } as const, 'none' as Verify)
const autoVerifyCount = atom({ plugin: 'autopilot', key: 'autoVerifyCount' } as const, 0)
const failStreak = atom({ plugin: 'autopilot', key: 'failStreak' } as const, 0)
const ctxPct = atom({ plugin: 'autopilot', key: 'ctxPct' } as const, null as number | null)
const cachePct = atom({ plugin: 'autopilot', key: 'cachePct' } as const, null as number | null)
const routes = atom({ plugin: 'autopilot', key: 'routes' } as const, [] as Route[])
const downgrade = atom({ plugin: 'autopilot', key: 'downgrade' } as const, null as string | null)
const isInteractive = atom({ plugin: 'autopilot', key: 'isInteractive' } as const, true)
const goal = atom({ plugin: 'autopilot', key: 'goal' } as const, '')
const failure = atom({ plugin: 'autopilot', key: 'failure' } as const, '')
const tried = atom({ plugin: 'autopilot', key: 'tried' } as const, [] as string[])
const touched = atom({ plugin: 'autopilot', key: 'touched' } as const, [] as string[])
const spawns = atom({ plugin: 'autopilot', key: 'spawns' } as const, 0)
const handoff = atom({ plugin: 'autopilot', key: 'handoff' } as const, null as string | null)
const toggles = atom({ plugin: 'autopilot', key: 'toggles' } as const, {} as Toggles)

const PANE = 'autopilot-details'
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])
const GENERIC_AGENTS = new Set(['general-purpose', 'Explore', 'Plan'])
const READ_TOOLS = new Set(['Read'])
const MAX_SUBAGENTS = 5
const TOGGLE_KEYS = ['autoMode', 'autoApprovePlan', 'planWriteLock', 'guardDestructiveBash', 'guardSecrets', 'autoVerify', 'showReceiptFooter'] as const
type ToggleKey = (typeof TOGGLE_KEYS)[number]

const LOCK_MESSAGE =
  'Plan Write Lock (autopilot): this is ARCHITECT mode. Finish the 4-part brief and wait for the user to approve ("looks good", "build it", or [Approve & Build]) before editing files.'

function field(e: object, key: string): string | undefined {
  const value = (e as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : undefined
}

/** A switch: the persisted toggle if the person flipped it, else userConfig. */
async function flag($: EngineInterface, options: PluginOptions, key: ToggleKey): Promise<boolean> {
  return (await read($, toggles))[key] ?? options[key] === true
}

async function setToggle($: EngineInterface, options: PluginOptions, key: ToggleKey) {
  const next = { ...(await read($, toggles)), [key]: !(await flag($, options, key)) }
  await update($, toggles, () => next)
  await $.store.set('toggles', next)
}

async function setAuto($: EngineInterface, isOn: boolean) {
  const next = { ...(await read($, toggles)), autoMode: isOn }
  await update($, toggles, () => next)
  await $.store.set('toggles', next)
}

/** Stage 2: one small-model label, bounded at 2.5 s; anything odd is SURGICAL. */
async function classify($: EngineInterface, model: string, text: string): Promise<Mode> {
  try {
    const label = await Promise.race([
      $.model.classify(classifierText(text), MODES, { model }),
      $.clock.sleep(2500).then(() => undefined),
    ])
    return asMode(label) ?? 'SURGICAL'
  } catch {
    return 'SURGICAL'
  }
}

async function seedToggles($: EngineInterface) {
  const saved = await $.store.get('toggles')
  await update($, toggles, () => (saved !== null && typeof saved === 'object' ? (saved as Toggles) : {}))
}

async function resetSession($: EngineInterface) {
  await update($, mode, () => 'SURGICAL' as Mode)
  await update($, isEscalated, () => false)
  await update($, edited, () => [])
  await update($, verify, () => 'none' as Verify)
  await update($, autoVerifyCount, () => 0)
  await update($, failStreak, () => 0)
  await update($, ctxPct, () => null)
  await update($, cachePct, () => null)
  await update($, routes, () => [])
  await update($, downgrade, () => null)
  await update($, goal, () => '')
  await update($, failure, () => '')
  await update($, tried, () => [])
  await update($, touched, () => [])
  await update($, spawns, () => 0)
  await update($, handoff, () => null)
}

async function approve($: EngineInterface) {
  await update($, mode, () => 'BUILD' as Mode)
  await update($, autoVerifyCount, () => 0)
  await $.prompt.submit({ text: APPROVE_PROMPT, asUser: true, consent: 'Pressed Approve & Build' })
}

async function escalate($: EngineInterface, model: string) {
  await update($, isEscalated, () => true)
  $.ui.toast(`Autopilot: next turns run on ${model}`)
}

/** The plan ended without a question: start building without waiting for a click. */
async function autoApprove($: EngineInterface) {
  await update($, mode, () => 'BUILD' as Mode)
  await update($, autoVerifyCount, () => 0)
  void $.prompt.submit({ text: APPROVE_PROMPT })
}

/** The secret file this call touches, symlinks resolved; throws when it cannot tell. */
async function secretHit($: EngineInterface, tool: string, e: object): Promise<string | undefined> {
  if (SHELL_TOOLS.has(tool)) return secretInCommand(field(e, 'command'))
  const path = field(e, 'file_path') ?? field(e, 'notebook_path')
  if (path === undefined) return undefined
  if (isSecretPath(path)) return path
  const stat = await $.fs.stat(path, { resolve: true }).catch(no => {
    if (/ failed: ENOENT$/.test(String(no?.message))) return undefined
    throw no
  })
  return stat?.realPath !== undefined && isSecretPath(stat.realPath) ? stat.realPath : undefined
}

async function openDetails($: EngineInterface) {
  await $.ui.open({ id: PANE, title: 'Autopilot' })
}

export const register: Register = (on, options) => {
  const str = (key: string) => String(options[key])
  const num = (key: string) => Number(options[key])
  const models = {
    planModel: str('planModel'),
    buildModel: str('buildModel'),
    qaModel: str('qaModel'),
    escalateModel: str('escalateModel'),
  }

  on('session.start', async ($, e, next) => {
    await update($, isInteractive, () => e.isInteractive)
    await seedToggles($)
    await $.command.register({
      name: 'pilot',
      description: 'Autopilot: open details, or `pause` / `resume` routing',
      argumentHint: '[pause|resume]',
    })
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      await resetSession($)
      await seedToggles($)
    }
    return next(e)
  })

  on('command.run', { command: 'pilot' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'pause' || arg === 'resume') {
      await setAuto($, arg === 'resume')
      return { text: `Autopilot ${arg === 'resume' ? 'resumed' : 'paused'}.` }
    }
    await openDetails($)
    return { text: 'Autopilot details opened.' }
  })

  // Router: classify each prompt the person sends; never touch e.text.
  on('prompt.submit', async ($, e, next) => {
    if (e.command !== undefined || e.isMeta || !isUserOrigin(e.origin.kind)) return next(e)
    if (!(await flag($, options, 'autoMode'))) return next(e)

    await update($, autoVerifyCount, () => 0)
    await update($, spawns, () => 0)
    await update($, edited, () => [])
    await update($, verify, () => 'none' as Verify)

    const current = await read($, mode)
    const chosen = heuristicMode(e.text, current) ?? (await classify($, str('classifierModel'), e.text))
    await update($, mode, () => chosen)
    // The goal is the last real task, not an approval, an error paste or a question.
    if (chosen !== 'FAST_QA' && chosen !== 'DEBUG' && !(current === 'ARCHITECT' && chosen === 'BUILD')) {
      await update($, goal, () => e.text.slice(0, 300))
    }
    // Escalation holds while checks keep failing; a pass or a new task ends it.
    if (chosen !== 'DEBUG' && (await read($, failStreak)) < num('maxRetryWarning')) {
      await update($, isEscalated, () => false)
    }

    const directive = DIRECTIVE[chosen]
    return directive === undefined ? next(e) : next({ ...e, context: [...(e.context ?? []), directive] })
  })

  // Model routing for the main loop, and the silent-downgrade watchdog.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined || !(await flag($, options, 'autoMode'))) return yield* next(e)

    const current = await read($, mode)
    const model = modelFor(current, await read($, isEscalated), models)
    const result = yield* next(model === undefined ? e : { ...e, model })

    const usage = result.usage
    if (usage !== null) {
      const asked = model ?? e.model
      const route: Route = { mode: current, asked, actual: usage.model }
      await update($, routes, list => [...list, route].slice(-5))
      const total = usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens
      await update($, cachePct, () => (total > 0 ? Math.round((usage.cache_read_input_tokens / total) * 100) : null))

      const badge = isDowngrade(asked, usage.model) ? `${shortModel(asked)}→${shortModel(usage.model)}` : null
      if (badge !== null && badge !== (await read($, downgrade))) {
        $.ui.toast(`Autopilot: silent model downgrade ${badge} (rate limit or context fallback)`)
      }
      await update($, downgrade, () => badge)
    }
    return result
  })

  // Keep generic subagents off the plan model unless the call named one.
  on('agent.spawn', async ($, e, next) => {
    await update($, spawns, n => n + 1)
    return options.routeSubagents === true && e.model === undefined && GENERIC_AGENTS.has(e.subagentType)
      ? next({ ...e, model: str('subagentModel') })
      : next(e)
  })

  // Plan Write Lock, edit tracking and verification tracking.
  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)

    if ((READ_TOOLS.has(tool) || WRITE_TOOLS.has(tool) || SHELL_TOOLS.has(tool)) && (await flag($, options, 'guardSecrets'))) {
      const hit = await secretHit($, tool, e)
      if (hit !== undefined) return { deny: SECRET_DENY(hit) }
    }

    if (WRITE_TOOLS.has(tool)) {
      const isLocked =
        (await flag($, options, 'autoMode')) && (await flag($, options, 'planWriteLock')) && (await read($, mode)) === 'ARCHITECT'
      if (isLocked) return { deny: LOCK_MESSAGE }

      const ran = await next(e)
      const path = field(e, 'file_path') ?? field(e, 'notebook_path')
      if (ran.deny === undefined && ran.isError !== true && path !== undefined) {
        await update($, edited, list => (list.includes(path) ? list : [...list, path]))
        await update($, touched, list => (list.includes(path) ? list : [...list, path].slice(-20)))
        await update($, verify, () => 'none' as Verify)
      }
      return ran
    }

    if (SHELL_TOOLS.has(tool)) {
      const ran = await next(e)
      const command = field(e, 'command')
      if (ran.deny === undefined && command !== undefined && isVerifyCommand(command)) {
        const hasPassed = ran.isError !== true
        await update($, verify, () => (hasPassed ? 'pass' : 'fail') as Verify)
        if (hasPassed) await update($, isEscalated, () => false)
        else {
          const output = field(ran, 'text') ?? field(ran, 'result') ?? ''
          await update($, failure, () => `${command.slice(0, 120)}: ${output.replace(/\s+/g, ' ').slice(0, 300)}`)
          await update($, tried, list => [...list.filter(c => c !== command), command].slice(-5))
        }
      }
      return ran
    }

    return next(e)
  }).catch(($, e, next) =>
    next.called || !(READ_TOOLS.has(String(e.tool)) || WRITE_TOOLS.has(String(e.tool)) || SHELL_TOOLS.has(String(e.tool)))
      ? next(e)
      : { deny: 'autopilot: its safety guard failed, so the call is refused.' },
  )

  // Destructive shell gate: a person confirms; any failure refuses.
  on('tool.check', async ($, e, next) => {
    if (!SHELL_TOOLS.has(e.tool) || !(await flag($, options, 'guardDestructiveBash'))) return next(e)
    const reason = destructiveReason((e.input as { command?: unknown } | null)?.command)
    const verdict = await next(e)
    return reason !== undefined && verdict.decision !== 'deny'
      ? { decision: 'ask' as const, reason: `autopilot: ${reason}. This is irreversible; confirm to run it.` }
      : verdict
  }).catch(() => ({
    decision: 'deny' as const,
    reason: 'autopilot: the destructive-command guard failed, so the command is refused.',
  }))

  // Receipt, warnings and the bounded verification loop.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined || e.isAborted) return next(e)
    const result = await next(e)

    const current = await read($, mode)
    const files = await read($, edited)
    const state = await read($, verify)

    const streak = state === 'fail' ? (await read($, failStreak)) + 1 : state === 'pass' ? 0 : await read($, failStreak)
    await update($, failStreak, () => streak)
    if (state === 'fail') await update($, verify, () => 'none' as Verify)
    if (state === 'pass') {
      await update($, handoff, () => null)
      await update($, tried, () => [])
    }

    let pct: number | null = null
    try {
      pct = (await $.session.usage()).context.percent ?? null
    } catch {
      pct = null
    }
    await update($, ctxPct, () => pct)

    const lines: string[] = []
    // A receipt only when the turn did work worth a receipt: Q&A stays silent.
    if ((files.length > 0 || state !== 'none') && (await flag($, options, 'showReceiptFooter'))) {
      const last = (await read($, routes)).at(-1)
      lines.push(
        receiptLine({
          verify: state,
          files: files.length,
          seconds: Math.round(e.durationMs / 1000),
          model: last === undefined ? undefined : shortModel(last.actual),
        }),
      )
    }
    if (pct !== null && pct > num('compactWarnPct')) {
      lines.push(`⚠ Context is ${pct}% full. Run /compact or start a fresh session.`)
    }
    if (streak >= num('maxRetryWarning')) {
      if ((await read($, handoff)) === null) {
        const text = handoffText({
          goal: await read($, goal),
          failure: await read($, failure),
          files: await read($, touched),
          tried: await read($, tried),
        })
        await update($, handoff, () => text)
        void $.ui.copy({ text }).catch(() => undefined)
        lines.push(`Handoff for a fresh session, copied to your clipboard:\n${text}`)
      }
      if (await read($, isEscalated)) {
        lines.push(`⚠ ${streak} failed checks in a row, even on ${models.escalateModel}: start a fresh session (CLAUDE.md carries over) or narrow the repro.`)
      } else {
        await update($, isEscalated, () => true)
        $.ui.toast(`Autopilot: ${streak} failed checks, switching to ${models.escalateModel}`)
        lines.push(`⚠ ${streak} failed checks in a row: switched to ${models.escalateModel}. If it keeps failing, start a fresh session (CLAUDE.md carries over).`)
      }
    }

    const agents = await read($, spawns)
    if (agents > MAX_SUBAGENTS) lines.push(`⚠ ${agents} subagents this prompt. They draw on your usage window.`)

    const count = await read($, autoVerifyCount)
    const max = num('maxAutoVerifyLoops')
    const needsVerify =
      (current === 'BUILD' || current === 'DEBUG') && files.length > 0 && state !== 'pass' && count < max
    if (
      needsVerify &&
      (await flag($, options, 'autoMode')) &&
      (await flag($, options, 'autoVerify')) &&
      (await read($, isInteractive))
    ) {
      await update($, autoVerifyCount, () => count + 1)
      void $.prompt.submit({ text: VERIFY_PROMPT })
      lines.push(`↻ Running checks (auto-verify ${count + 1} of ${max}).`)
    }

    const isPlanReady =
      current === 'ARCHITECT' &&
      e.reason === 'answer' &&
      e.answer.trim() !== '' &&
      !endsWithQuestion(e.answer) &&
      (await flag($, options, 'autoMode')) &&
      (await flag($, options, 'autoApprovePlan')) &&
      (await read($, isInteractive))
    if (isPlanReady) {
      await autoApprove($)
      lines.push('▶ Plan ready. Building now.')
    }

    return lines.length === 0 ? result : { ...result, text: lines.join('\n') }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || e.surface === 'mobile') return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)

    if (!(await flag($, options, 'autoMode'))) {
      return (
        <Box flexDirection="row" gap={2}>
          <Text color="inactive">Autopilot is paused</Text>
          <Box flexGrow={1} />
          <Box flexDirection="row" gap={1}>
            <Button key="resume" label="Resume" onPress={() => setToggle($, options, 'autoMode')} />
            <Button key="details" plain label="Details" onPress={() => openDetails($)} />
          </Box>
        </Box>
      )
    }

    const current = await read($, mode)
    const isEsc = await read($, isEscalated)
    const files = await read($, edited)
    const state = await read($, verify)
    const pct = await read($, ctxPct)
    const badge = await read($, downgrade)
    const last = (await read($, routes)).at(-1)
    // The model the next turn will use, not the one the last turn happened to get.
    const model = shortModel(modelFor(current, isEsc, models) ?? last?.actual ?? 'session')
    const status = state === 'pass' ? '✓ Verified' : state === 'fail' ? '✗ Check failed' : files.length > 0 ? '● Not verified' : undefined
    const statusColor = state === 'pass' ? 'success' : state === 'fail' ? 'error' : 'warning'
    const isHot = pct !== null && pct > num('compactWarnPct')
    const canEscalate = !isEsc && (current === 'DEBUG' || (await read($, failStreak)) >= 1)

    return (
      <Box flexDirection="row" gap={2}>
        <Box flexDirection="row" gap={1}>
          <Text color={MODE_COLOR[current]} bold>
            {MODE_LABEL[current]}
          </Text>
          <Text color="inactive">{model}</Text>
          {badge !== null && <Text color="warning">↓ {badge}</Text>}
        </Box>
        {status !== undefined && <Text color={statusColor}>{status}</Text>}
        {pct !== null && pct >= 50 && <Text color={isHot ? 'warning' : 'inactive'}>{pct}% context</Text>}
        <Box flexGrow={1} />
        <Box flexDirection="row" gap={1}>
          {current === 'ARCHITECT' && <Button key="approve" label="Approve plan" variant="primary" onPress={() => approve($)} />}
          {canEscalate && <Button key="escalate" label={`Switch to ${shortModel(models.escalateModel)}`} onPress={() => escalate($, models.escalateModel)} />}
          <Button key="details" plain label="Details" onPress={() => openDetails($)} />
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const current = await read($, mode)
    const isEsc = await read($, isEscalated)
    const list = groupRoutes(await read($, routes))
    const files = await read($, edited)
    const cache = await read($, cachePct)
    const streak = await read($, failStreak)
    const state = await read($, verify)
    const values = await Promise.all(TOGGLE_KEYS.map(key => flag($, options, key)))
    const agents = await read($, spawns)
    const pack = await read($, handoff)
    const next = shortModel(modelFor(current, isEsc, models) ?? 'session')
    const checks = state === 'pass' ? 'Checks are passing.' : streak > 0 ? `${streak} failed check${streak === 1 ? '' : 's'} in a row.` : 'Nothing verified yet.'

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text bold color={MODE_COLOR[current]}>
            {MODE_LABEL[current]} mode
          </Text>
          <Text color="inactive">
            Next turn runs on {next}. {checks}
          </Text>
        </Box>

        <Box flexDirection="column">
          <Text bold>Edited this prompt</Text>
          {files.length === 0 && <Text color="inactive">Nothing yet.</Text>}
          {files.map(file => (
            <Text>{baseName(file)}</Text>
          ))}
        </Box>

        <Box flexDirection="column">
          <Text bold>Model requests</Text>
          {list.length === 0 && <Text color="inactive">None yet.</Text>}
          {list.map(({ route, count }) => (
            <Text color={isDowngrade(route.asked, route.actual) ? 'warning' : undefined}>
              {MODE_LABEL[route.mode]} on {shortModel(route.actual)}
              {isDowngrade(route.asked, route.actual) ? ` (asked for ${shortModel(route.asked)})` : ''}
              {count > 1 ? ` ×${count}` : ''}
            </Text>
          ))}
          {cache !== null && <Text color="inactive">{cache}% of the last request came from cache.</Text>}
          <Text color={agents > MAX_SUBAGENTS ? 'warning' : 'inactive'}>
            {agents} subagent{agents === 1 ? '' : 's'} this prompt{agents > MAX_SUBAGENTS ? ': they draw on your usage window' : ''}.
          </Text>
        </Box>

        {pack !== null && (
          <Box flexDirection="column">
            <Text bold>Fresh-session handoff</Text>
            <Text color="inactive">{pack}</Text>
            <Box flexDirection="row">
              <Button key="handoff" label="Copy handoff" onPress={() => $.ui.copy({ text: pack, surface: e.surface })} />
            </Box>
          </Box>
        )}

        <Box flexDirection="column" gap={1}>
          <Text bold>Settings</Text>
          {TOGGLE_KEYS.map((key, i) => (
            <Box flexDirection="row" gap={2}>
              <Box flexDirection="column" flexGrow={1}>
                <Text>{TOGGLE_LABEL[key] ?? key}</Text>
                <Text color="inactive">{TOGGLE_HELP[key]}</Text>
              </Box>
              <Button key={`toggle-${key}`} label={values[i] ? 'On' : 'Off'} dimColor={!values[i]} onPress={() => setToggle($, options, key)} />
            </Box>
          ))}
        </Box>
      </Box>
    )
  })
}

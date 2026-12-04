import type { Color } from 'claude-code'

import type { Mode, Route, Verify } from '../types'

export const MODES: readonly Mode[] = ['FAST_QA', 'SURGICAL', 'ARCHITECT', 'BUILD', 'DEBUG', 'CREATIVE']

const APPROVAL =
  /\b(looks good|lgtm|approved?|go ahead|build it|ship it|yes,? do it|sounds good|proceed|let'?s go|go for it)\b|^\s*(go|yes|ok|okay|do it)\b/i
const NOT_APPROVAL = /\b(don'?t|do not|not yet|wait|hold on|but|however|instead|change|why|what if)\b|\?/i

/** A short plain "go" while a plan is on the table. */
export function isApproval(text: string): boolean {
  return text.length <= 160 && APPROVAL.test(text) && !NOT_APPROVAL.test(text)
}

const DEBUG_SIGNS =
  /Traceback \(most recent call last\)|^\s+at \S.*:\d+(:\d+)?\)?$|\b[A-Z]\w*(Error|Exception)\b:|\bFAIL(ED)?\b|panicked at|Segmentation fault|npm ERR!|error\[E\d{4}\]|error TS\d+|\b\d+ (failing|failed)\b|exit code [1-9]/m
const EDIT_VERB =
  /\b(add|fix|change|update|edit|refactor|implement|create|build|write|make|remove|delete|rename|move|replace|migrate|install|generate|set up|rewrite)\b/i
const QUESTION = /^\s*(what|why|how|when|where|which|who|is|are|does|do|can|could|should|explain|describe|tell me)\b/i

const VISUAL_FIX =
  /\b(misaligned|overflow(s|ing)?|cut off|clipped|overlap(s|ping)?|looks? (wrong|off|broken|bad)|fix (this|the) (layout|ui|spacing|alignment|bug))\b/i
const INSPIRATION = /\b(inspired|inspiration|style of|similar to|like this one|mood ?board|reference)\b/i

const PLAN_EXIT = /^\s*(never ?mind|cancel|new task|stop planning|(forget|scrap) (the|that|this) plan)\b/i

/**
 * Stage 1: zero-latency heuristics; undefined means ask the classifier.
 * Plan mode holds (answers to its questions are not new tasks) until the person
 * approves, pastes an error, or says to drop the plan.
 */
export function heuristicMode(text: string, current: Mode): Mode | undefined {
  if (current === 'ARCHITECT' && !PLAN_EXIT.test(text)) {
    if (isApproval(text)) return 'BUILD'
    return DEBUG_SIGNS.test(text) ? 'DEBUG' : 'ARCHITECT'
  }
  if (DEBUG_SIGNS.test(text)) return 'DEBUG'
  // A screenshot of a defect is a bug to fix, not design inspiration.
  if (text.length <= 400 && VISUAL_FIX.test(text) && !INSPIRATION.test(text)) return 'SURGICAL'
  const isShort = text.length <= 240 && !text.includes('\n')
  if (isShort && !EDIT_VERB.test(text) && (QUESTION.test(text) || text.trim().endsWith('?'))) return 'FAST_QA'
  return undefined
}

/** What the classifier reads: the label meanings, then the prompt as data. */
export function classifierText(text: string): string {
  return [
    'Classify this request to a coding assistant.',
    'FAST_QA: a question or explanation, no file changes.',
    'SURGICAL: a small targeted edit to existing code.',
    'ARCHITECT: a new app, feature or multi-file refactor that needs a plan first.',
    'BUILD: implement an already agreed plan.',
    'DEBUG: an error, stack trace or failing test to fix.',
    'CREATIVE: writing, naming or visual/design direction.',
    '',
    'Request:',
    text.slice(0, 2000),
  ].join('\n')
}

/** What the UI calls each mode. */
export const MODE_LABEL: Record<Mode, string> = {
  FAST_QA: 'Ask',
  SURGICAL: 'Edit',
  ARCHITECT: 'Plan',
  BUILD: 'Build',
  DEBUG: 'Debug',
  CREATIVE: 'Write',
}

export const TOGGLE_LABEL: Record<string, string> = {
  autoMode: 'Auto-routing',
  autoApprovePlan: 'Auto-approve plans',
  guardSecrets: 'Secrets fence',
  planWriteLock: 'Plan lock',
  guardDestructiveBash: 'Shell guard',
  autoVerify: 'Auto-verify',
  showReceiptFooter: 'Receipt',
}

/** Theme keys, so the band follows the person's theme instead of a fixed accent. */
export const MODE_COLOR: Record<Mode, Color> = {
  FAST_QA: 'subtle',
  SURGICAL: 'autoAccept',
  ARCHITECT: 'planMode',
  BUILD: 'autoAccept',
  DEBUG: 'warning',
  CREATIVE: 'suggestion',
}

export const TOGGLE_HELP: Record<string, string> = {
  autoMode: 'Pick the mode and model for each prompt',
  autoApprovePlan: 'Start building as soon as the plan ends without a question',
  guardSecrets: 'Refuse reads and edits of .env files, keys and credentials',
  planWriteLock: 'Block file edits until you approve a plan',
  guardDestructiveBash: 'Ask before rm -rf, force push and other irreversible commands',
  autoVerify: 'Run checks after edits that nothing has verified',
  showReceiptFooter: 'Add a summary line after turns that edit files',
}

/** The line under an answer: outcome first, then what it cost. */
export function receiptLine(a: { verify: Verify; files: number; seconds: number; model: string | undefined }): string {
  const head = a.verify === 'pass' ? '✓ Verified.' : a.verify === 'fail' ? '✗ Check failed.' : '● Not verified.'
  const work = a.files > 0 ? `Edited ${a.files} file${a.files === 1 ? '' : 's'} in ${a.seconds}s` : `Ran in ${a.seconds}s`
  return `${head} ${work}${a.model === undefined ? '' : ` on ${a.model}`}.`
}

/** Consecutive identical requests collapse to one row with a count. */
export function groupRoutes(list: readonly Route[]): { route: Route; count: number }[] {
  const out: { route: Route; count: number }[] = []
  for (const route of list) {
    const last = out.at(-1)
    if (last && last.route.mode === route.mode && last.route.asked === route.asked && last.route.actual === route.actual) last.count++
    else out.push({ route, count: 1 })
  }
  return out
}

export const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path

export function asMode(label: string | undefined): Mode | undefined {
  return MODES.find(m => m === label?.trim().toUpperCase())
}

/** Byte-stable directives: constant text, never interpolated, each under 80 tokens. */
export const DIRECTIVE: Partial<Record<Mode, string>> = {
  ARCHITECT:
    '[autopilot: ARCHITECT] No file edits yet. Brief: Goal; Constraints; Evals (pass/fail checks that can say no, and how to run them); Non-goals. State WHAT, not HOW; keep small tools small. Settle ambiguity yourself and note assumptions; ask (max 5) only if truly blocked. A plan ending without a question is auto-approved.',
  BUILD:
    '[autopilot: BUILD] Follow the agreed plan and evals. Prove it with real checks before saying done. Fix causes, never data that hides a display bug. Finish with one sweep for regressions and waste.',
  SURGICAL:
    '[autopilot: SURGICAL] Change only what was asked; leave unrelated working code alone. Explain unfamiliar code in a line first. For a UI bug screenshot, fix the defect and keep matching sibling elements consistent.',
  DEBUG:
    '[autopilot: DEBUG] Trace the root cause from the full error before editing. Run the failing test or repro to confirm the fix; never patch blindly.',
  CREATIVE:
    '[autopilot: CREATIVE] Reason from the described intent, style and constraints and make something original; never copy reference inputs. A screenshot of a bug to fix is a defect, not inspiration.',
}

export const VERIFY_PROMPT =
  '[autopilot] Files were edited but no passing test, build or typecheck ran yet. Run the relevant check now and report the exact pass/fail result; if it fails, fix the cause and run it again.'

/** Sent by autopilot itself, so it carries the BUILD rules a typed prompt would get as context. */
export const APPROVE_PROMPT =
  'Plan approved. Build it now: follow the plan and evals, prove it with real checks before saying done, fix causes not data, and finish with one sweep for regressions.'

/** True when the answer ends by asking the person something, so it must wait for them. */
export function endsWithQuestion(answer: string): boolean {
  const tail = answer.trim().split('\n').filter(line => line.trim() !== '').at(-1) ?? ''
  return /\?[\s)*_`"']*$/.test(tail)
}

const SECRET_EXAMPLE = /^\.env\.(example|sample|template)$/
const SECRET_NAME = /^(\.env(\..+)?|\.npmrc|id_(rsa|ed25519).*|.+\.(pem|key))$/

/** A path that holds credentials; .env.example and its siblings stay readable. */
export function isSecretPath(path: string): boolean {
  const p = path.replace(/\\/g, '/').toLowerCase()
  const name = p.split('/').pop() ?? ''
  if (SECRET_EXAMPLE.test(name)) return false
  return SECRET_NAME.test(name) || /(^|\/)\.aws\/credentials$/.test(p)
}

/** The first secret file a shell command names, or undefined. Throws on non-strings so the guard fails closed. */
export function secretInCommand(command: unknown): string | undefined {
  if (typeof command !== 'string') throw new TypeError('shell command is not a string')
  return command
    .split(/[\s"'`;|&<>()=,]+/)
    .filter(token => token !== '')
    .find(isSecretPath)
}

export const SECRET_DENY = (what: string): string =>
  `Secrets fence (autopilot): ${baseName(what)} holds credentials and stays out of the conversation. Ask the user for the one non-secret value you need instead, or use .env.example.`

/** What a fresh session needs to pick up a bug the current thread could not fix. */
export function handoffText(a: { goal: string; failure: string; files: readonly string[]; tried: readonly string[] }): string {
  return [
    'Fresh-session handoff (CLAUDE.md carries over on its own).',
    `Goal: ${a.goal === '' ? '(not captured)' : a.goal}`,
    `Failing check: ${a.failure === '' ? '(none recorded)' : a.failure}`,
    `Files touched: ${a.files.length === 0 ? 'none' : a.files.map(baseName).join(', ')}`,
    `Already tried and failed:${a.tried.length === 0 ? ' nothing recorded' : ''}`,
    ...a.tried.map(command => `- ${command}`),
    'Start by reproducing the failure, find the root cause, then fix it and rerun the same check.',
  ].join('\n')
}

export type ModelOptions = {
  planModel: string
  buildModel: string
  qaModel: string
  escalateModel: string
}

/** The model a main-loop turn runs on; undefined leaves the session's. */
export function modelFor(mode: Mode, isEscalated: boolean, o: ModelOptions): string | undefined {
  if (isEscalated && mode !== 'FAST_QA') return o.escalateModel
  switch (mode) {
    case 'ARCHITECT':
      return o.planModel
    case 'FAST_QA':
      return o.qaModel
    case 'BUILD':
    case 'SURGICAL':
    case 'DEBUG':
      return o.buildModel
    case 'CREATIVE':
      return undefined
  }
}

function tier(model: string): number {
  const m = model.toLowerCase()
  return m.includes('opus') ? 3 : m.includes('sonnet') ? 2 : m.includes('haiku') ? 1 : 0
}

/** True when the answering model is a lower family than the one asked for. */
export function isDowngrade(asked: string, actual: string): boolean {
  const a = tier(asked)
  const b = tier(actual)
  return a > 0 && b > 0 && b < a
}

export function shortModel(model: string): string {
  const t = tier(model)
  return t === 3 ? 'opus' : t === 2 ? 'sonnet' : t === 1 ? 'haiku' : model
}

const VERIFY_CMD =
  /\b(npm|pnpm|yarn|bun)\s+(run\s+)?(test|build|lint|typecheck|check)\b|\b(tsc|pytest|jest|vitest|mocha|eslint|ruff|mypy|pyright)\b|\bcargo\s+(test|build|check|clippy)\b|\bgo\s+(test|build|vet)\b|\bdotnet\s+(test|build)\b|\bmvn\s+(test|verify)\b|\bgradlew?\s+(test|build|check)\b|\bmake\s+(test|check|build)\b|\bclaude\s+plugin\s+(test|validate)\b/

export function isVerifyCommand(command: string): boolean {
  return VERIFY_CMD.test(command)
}

const DESTRUCTIVE: readonly [RegExp, string][] = [
  [/\brm\s+(-\S*\s+)*(-[a-zA-Z]*[rR][a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*[rR])\b|\brm\s+(-\S+\s+)*(--recursive\s+--force|--force\s+--recursive)\b/, 'recursive force delete (rm -rf)'],
  [/\bgit\s+push\b[^|;&\n]*(\s--force(-with-lease)?\b|\s-f\b|\s\+\S)/, 'git force push'],
  [/\bgit\s+reset\b[^|;&\n]*\s--hard\b/, 'git reset --hard'],
  [/\bgit\s+clean\b[^|;&\n]*\s-[a-zA-Z]*f/, 'git clean -f'],
  [/\b(drop\s+(table|database|schema)|truncate\s+table)\b/i, 'SQL DROP/TRUNCATE'],
  [/\brm\s+(-\S+\s+)*("|')?(\/|~|\.\.[\\/]|[A-Za-z]:[\\/])/, 'delete outside the project root'],
  [/\bRemove-Item\b[^|;\n]*-Recurse\b/i, 'Remove-Item -Recurse'],
]

/**
 * Why a shell command needs a person's yes, or undefined when it is safe.
 * Throws on input it cannot read, so the guard's catch fails closed.
 */
export function destructiveReason(command: unknown): string | undefined {
  if (typeof command !== 'string') throw new TypeError('shell command is not a string')
  return DESTRUCTIVE.find(([re]) => re.test(command))?.[1]
}

export function isUserOrigin(kind: string): boolean {
  return kind === 'composer' || kind === 'bridge' || kind === 'sdk'
}

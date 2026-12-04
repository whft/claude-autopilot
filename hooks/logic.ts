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

/** Byte-stable directives: constant text, never interpolated. */
export const DIRECTIVE: Partial<Record<Mode, string>> = {
  ARCHITECT:
    '[autopilot: ARCHITECT] Before changing any file: if anything material is ambiguous, ask up to 5 sharp questions and stop. Otherwise state WHAT, not HOW, as a 4-part brief: Goal; Constraints; Strict pass/fail evals (each able to return "no"); Non-goals. Then wait for approval. File edits stay locked until the user approves.',
  SURGICAL:
    '[autopilot: SURGICAL] Change only the requested behavior and leave unrelated working code untouched. If the code is unfamiliar, say briefly what you will touch before editing.',
  DEBUG:
    '[autopilot: DEBUG] Identify the root cause before editing, fix it cleanly, then run the relevant test or repro and report the exact result.',
  CREATIVE:
    '[autopilot: CREATIVE] Work from the intent and criteria and produce an original direction; never clone reference inputs verbatim.',
}

export const VERIFY_PROMPT =
  '[autopilot] Files were edited but no passing test, build or typecheck ran yet. Run the relevant check now and report the exact pass/fail result; if it fails, fix the cause and run it again.'

export const APPROVE_PROMPT = 'Approved. Build it.'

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

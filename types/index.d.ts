export type Mode = 'FAST_QA' | 'SURGICAL' | 'ARCHITECT' | 'BUILD' | 'DEBUG' | 'CREATIVE'
export type Verify = 'none' | 'pass' | 'fail'
export type Route = { mode: Mode; asked: string; actual: string }
/** Per-session overrides of the userConfig switches, persisted in $.store. */
export type Toggles = {
  autoMode?: boolean
  planWriteLock?: boolean
  guardDestructiveBash?: boolean
  autoVerify?: boolean
  showReceiptFooter?: boolean
  autoApprovePlan?: boolean
  guardSecrets?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    autopilot: {
      mode: Mode
      isEscalated: boolean
      edited: string[]
      verify: Verify
      autoVerifyCount: number
      failStreak: number
      ctxPct: number | null
      cachePct: number | null
      routes: Route[]
      downgrade: string | null
      isInteractive: boolean
      toggles: Toggles
      goal: string
      failure: string
      tried: string[]
      touched: string[]
      spawns: number
      handoff: string | null
    }
  }
}

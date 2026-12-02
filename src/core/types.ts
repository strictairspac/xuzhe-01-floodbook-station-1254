export type InputValue = string | number
export type Field = { key: string; label: string; type: 'number' | 'text' | 'select'; unit?: string; min?: number; max?: number; step?: number; options?: string[] }
export type Item = {
  id: string
  name: string
  group: string
  values: Record<string, InputValue>
  note: string
  /** 保存版本号：种子与迁移数据为 1，每成功保存一次递增 */
  rev?: number
  /** 最近一次成功保存的 ISO 时间 */
  updatedAt?: string
}
export type Scenario = { name: string; description: string; values: Record<string, InputValue> }
export type Tone = 'good' | 'warn' | 'neutral'
export type Finding = { id: string; title: string; detail: string; value: string; tone: Tone }
export type Metric = { label: string; value: string; detail: string }
export type Mark = { label: string; value: number; limit?: number; group?: string }
export type Plot = { title: string; unit: string; marks: Mark[]; variant: 'bars' | 'line' | 'range' | 'matrix' | 'stack' }
export type Result = { headline: string; summary: string; metrics: Metric[]; findings: Finding[]; plot: Plot }
export type Parameters = Record<string, InputValue>

export type Role = 'operator' | 'reviewer' | 'reader'

/** 演算时被引用的一条读数的留痕版本 */
export type InputRef = {
  id: string
  /** 记录名称（不含 id 后缀） */
  name: string
  /** 演算时该记录的保存版本 */
  rev: number
  /** 演算时记录内容指纹 */
  fingerprint: string
  /** 演算时的水尺关键字段，供凭证对照 */
  minute?: number
  height?: number
  sensor?: string
}

export type Snapshot = {
  id: string
  at: string
  scenario: string
  parameters: Parameters
  /** 展示用输入名称，形如「06:40 起报 · SW01」 */
  inputs: string[]
  /** 结构化输入留痕，签发新鲜度校验以此为准 */
  inputRefs: InputRef[]
  result: Result
}
export type Handoff = { runId: string; at: string; note: string }
export type State = { items: Item[]; runs: Snapshot[]; handoffs: Handoff[]; role: Role }

/** 签发时发现演算用过的读数已变动 */
export type FreshnessIssue = {
  id: string
  name: string
  kind: 'updated' | 'removed'
  /** 演算时的版本 */
  before: InputRef
  /** 磁盘上的当前版本（撤掉时不存在） */
  current?: Item
}
export type FreshnessReport = { fresh: boolean; issues: FreshnessIssue[] }

/** 同一读数被两个标签页同时修改时的冲突对照包 */
export type ConflictReport = {
  id: string
  /** modified：先保存的版本仍在；removed：该记录已被另一标签页撤掉 */
  reason: 'modified' | 'removed'
  /** 后保存者打开编辑器时所基于的版本 */
  baseRev?: number
  /** 先保存的那份（共享存储中的现状） */
  current?: Item
  /** 后保存者刚提交的那份 */
  incoming: Item
}

export type SaveResult =
  | { ok: true; item: Item }
  | { ok: false; kind: 'invalid'; error: string }
  | { ok: false; kind: 'conflict'; conflict: ConflictReport }

export type SignResult =
  | { ok: true; handoff: Handoff }
  | { ok: false; kind: 'invalid'; error: string }
  | { ok: false; kind: 'stale'; freshness: FreshnessReport }

export type RecalculateResult =
  | { ok: true; run: Snapshot }
  | { ok: false; error: string }

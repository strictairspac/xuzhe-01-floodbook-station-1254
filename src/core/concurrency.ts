import type {
  FreshnessIssue,
  FreshnessReport,
  Handoff,
  InputRef,
  Item,
  Role,
  Snapshot,
  State,
} from './types'

/** 记录的当前保存版本号（缺少标记的旧数据按第 1 版处理） */
export function itemRev(item: Item): number {
  return typeof item.rev === 'number' && Number.isInteger(item.rev) && item.rev > 0 ? item.rev : 1
}

/** 归一化一条记录，补齐版本字段并规整可编辑内容 */
export function normalizeItem(item: Partial<Item> & { id: string }): Item {
  return {
    id: String(item.id),
    name: String(item.name ?? ''),
    group: String(item.group ?? ''),
    note: String(item.note ?? ''),
    values: { ...(item.values ?? {}) },
    rev: itemRev(item as Item),
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : '',
  }
}

function stableValues(values: Record<string, unknown>): Record<string, unknown> {
  return Object.keys(values)
    .sort()
    .reduce<Record<string, unknown>>((acc, key) => {
      acc[key] = values[key]
      return acc
    }, {})
}

/** 记录实质内容的稳定指纹：名称、分组、全部字段值、备注 */
export function contentFingerprint(item: Pick<Item, 'name' | 'group' | 'values' | 'note'>): string {
  return JSON.stringify({
    n: item.name.trim(),
    g: item.group.trim(),
    v: stableValues(item.values),
    note: item.note ?? '',
  })
}

/** 为一次演算的输入记录生成留痕引用 */
export function buildInputRefs(items: Item[]): InputRef[] {
  return items.map(item => {
    const minute = Number(item.values.minute)
    const height = Number(item.values.height)
    return {
      id: item.id,
      name: item.name,
      rev: itemRev(item),
      fingerprint: contentFingerprint(item),
      minute: Number.isFinite(minute) ? minute : undefined,
      height: Number.isFinite(height) ? height : undefined,
      sensor: typeof item.values.sensor === 'string' ? item.values.sensor : undefined,
    }
  })
}

/** 旧版快照只有「名称 · id」字符串时，尽力还原引用 id */
export function legacyInputRefs(inputs: string[]): InputRef[] {
  return inputs.map(label => {
    const separator = label.lastIndexOf(' · ')
    const id = separator >= 0 ? label.slice(separator + 3) : label
    const name = separator >= 0 ? label.slice(0, separator) : label
    return { id, name, rev: 1, fingerprint: '' }
  })
}

export function snapshotInputRefs(run: Snapshot): InputRef[] {
  return Array.isArray(run.inputRefs) && run.inputRefs.length ? run.inputRefs : legacyInputRefs(run.inputs ?? [])
}

/**
 * 签发前新鲜度校验：
 * 演算引用过的记录被更新（指纹/版本变化）或撤掉 → 不新鲜，必须重算；
 * 未被引用的记录无论怎样变动都不影响。
 */
export function checkFreshness(run: Snapshot, items: Item[]): FreshnessReport {
  const currentById = new Map(items.map(item => [item.id, item]))
  const issues: FreshnessIssue[] = []
  for (const before of snapshotInputRefs(run)) {
    const current = currentById.get(before.id)
    if (!current) {
      issues.push({ id: before.id, name: before.name, kind: 'removed', before })
      continue
    }
    const fingerprintChanged = before.fingerprint
      ? contentFingerprint(current) !== before.fingerprint
      : itemRev(current) !== before.rev
    if (fingerprintChanged) {
      issues.push({ id: before.id, name: before.name, kind: 'updated', before, current })
    }
  }
  return { fresh: issues.length === 0, issues }
}

/** 按 id 并集合并只增集合（演算历史）；同 id 保留内容较新的一方 */
export function unionById<T extends { id: string }>(local: T[], remote: T[]): T[] {
  const merged = new Map<string, T>()
  for (const entry of local) merged.set(entry.id, entry)
  for (const entry of remote) {
    const existing = merged.get(entry.id)
    if (!existing) {
      merged.set(entry.id, entry)
    } else if (isNewerRevision(existing, entry)) {
      merged.set(entry.id, entry)
    }
  }
  return [...merged.values()]
}

function revisionOf(entry: unknown): number {
  const rev = (entry as { rev?: unknown })?.rev
  return typeof rev === 'number' ? rev : 0
}

function isNewerRevision(localEntry: { id: string }, remoteEntry: { id: string } & Record<string, unknown>): boolean {
  // 演算快照按时间倒序存储，没有 rev；同 id 不会重复，这里仅用于记录
  if ('rev' in remoteEntry || 'rev' in (localEntry as Record<string, unknown>)) {
    return revisionOf(remoteEntry) > revisionOf(localEntry)
  }
  return false
}

/** 交接凭证按 runId 唯一；并发签发同一演算时保留先写入的一份 */
export function unionHandoffs(local: Handoff[], remote: Handoff[]): Handoff[] {
  const merged = new Map<string, Handoff>()
  for (const handoff of local) merged.set(handoff.runId, handoff)
  for (const handoff of remote) {
    if (!merged.has(handoff.runId)) merged.set(handoff.runId, handoff)
  }
  return [...merged.values()]
}

/**
 * 跨标签页状态合并。集合按主键并集，记录同 id 取保存版本更高者；
 * keepRole 用于 storage 事件到达的标签页：各标签页保留自己当前选择的演示身份。
 */
export function mergeStates(local: State, remote: State, options: { keepRole?: boolean } = {}): State {
  return {
    items: unionById(local.items, remote.items),
    runs: unionById(local.runs, remote.runs),
    handoffs: unionHandoffs(local.handoffs, remote.handoffs),
    role: options.keepRole ? local.role : remote.role,
  }
}

const ROLES: Role[] = ['operator', 'reviewer', 'reader']

/** 校验并归一化持久化状态；损坏或缺少字段时返回 undefined */
export function normalizeState(data: unknown): State | undefined {
  if (!data || typeof data !== 'object') return undefined
  const raw = data as Partial<State>
  if (!Array.isArray(raw.items) || !Array.isArray(raw.runs) || !Array.isArray(raw.handoffs)) return undefined
  const role = ROLES.includes(raw.role as Role) ? (raw.role as Role) : 'operator'
  return {
    items: raw.items.filter(item => item && typeof item === 'object' && typeof (item as Item).id === 'string').map(normalizeItem),
    runs: raw.runs.filter(run => run && typeof run === 'object' && typeof (run as Snapshot).id === 'string'),
    handoffs: raw.handoffs
      .filter(handoff => handoff && typeof handoff === 'object' && typeof (handoff as Handoff).runId === 'string')
      .map(handoff => ({ runId: String(handoff.runId), at: String(handoff.at ?? ''), note: String(handoff.note ?? '') })),
    role,
  }
}

import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { readState, writeState, parseStoredState, STORAGE_KEY } from './storage'
import { createSnapshot } from './snapshots'
import { validateFields } from './validation'
import {
  checkFreshness,
  mergeStates,
  normalizeItem,
  snapshotInputRefs,
  unionById,
  unionHandoffs,
} from './concurrency'
import type {
  ConflictReport,
  Handoff,
  Item,
  Parameters,
  RecalculateResult,
  Role,
  SaveResult,
  SignResult,
  State,
} from './types'

function seedState(): State {
  return { items: seedRecords.map(normalizeItem), runs: [], handoffs: [], role: 'operator' }
}

export type SaveOptions = { force?: boolean }

export function createWorkspace() {
  let current: State = readState() ?? seedState()
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  /** 每次写入前以浏览器存储中的最新状态为底，避免其他标签页的提交被整态覆盖 */
  function baseState(): State {
    return readState() ?? current
  }

  function mergeCollections(base: State): State {
    return {
      ...base,
      items: base.items,
      runs: unionById(base.runs, current.runs),
      handoffs: unionHandoffs(base.handoffs, current.handoffs),
      role: current.role,
    }
  }

  function handleStorageEvent(event: StorageEvent) {
    if (event.key !== STORAGE_KEY) return
    const remote = parseStoredState(event.newValue)
    if (!remote) return
    // 其他标签页已把新提交写入共享存储：按主键并集合并，记录以更高保存版本为准；
    // 本标签页选择的演示身份保持不变。
    current = mergeStates(current, remote, { keepRole: true })
    for (const refresh of observers) refresh()
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorageEvent)
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    /** 测试或热替换时移除跨标签页监听 */
    destroy() {
      if (typeof window !== 'undefined') window.removeEventListener('storage', handleStorageEvent)
      observers.clear()
    },
    role(role: Role) {
      return commit({ ...current, role })
    },

    /**
     * 保存一条读数。
     * - 新记录直接追加，不同标签页同时提交的不同读数都会保留；
     * - 已有记录若在编辑器打开后被另一标签页先保存（基础版本不一致），
     *   普通保存返回 conflict，磁盘上先保存的那份不动，由后保存者对照后决定；
     * - force 表示对照两份后明确选择用当前提交覆盖。
     */
    save(source: Item, options: SaveOptions = {}): SaveResult {
      if (current.role !== 'operator') return { ok: false, kind: 'invalid', error: '当前身份仅可查看原始记录。' }
      const item = normalizeItem({ ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } })
      if (!item.name || !item.group) return { ok: false, kind: 'invalid', error: '请填写记录名称和分组。' }
      const validationError = validateFields(fields, item.values)
      if (validationError) return { ok: false, kind: 'invalid', error: validationError }

      const base = baseState()

      if (!item.id) {
        item.id = crypto.randomUUID()
        item.rev = 1
        item.updatedAt = new Date().toISOString()
        const next = mergeCollections(base)
        next.items = [...base.items, item]
        const error = commit(next)
        return error ? { ok: false, kind: 'invalid', error } : { ok: true, item }
      }

      const stored = base.items.find(existing => existing.id === item.id)
      const baseRev = typeof source.rev === 'number' ? source.rev : undefined

      if (stored && !options.force) {
        const concurrentChange = baseRev !== undefined && baseRev !== (stored.rev ?? 1)
        const sameRevButDifferent = baseRev === undefined && JSON.stringify(source.values) !== JSON.stringify(stored.values)
        if (concurrentChange || sameRevButDifferent) {
          const conflict: ConflictReport = {
            id: item.id,
            reason: 'modified',
            baseRev,
            current: stored,
            incoming: item,
          }
          return { ok: false, kind: 'conflict', conflict }
        }
      }

      if (!stored && !options.force) {
        const conflict: ConflictReport = { id: item.id, reason: 'removed', baseRev, incoming: item }
        return { ok: false, kind: 'conflict', conflict }
      }

      const persisted: Item = stored
        ? { ...item, rev: (stored.rev ?? 1) + 1, updatedAt: new Date().toISOString() }
        : { ...item, rev: 1, updatedAt: new Date().toISOString() }

      const next = mergeCollections(base)
      next.items = stored
        ? base.items.map(existing => (existing.id === item.id ? persisted : existing))
        : [...base.items, persisted]
      const error = commit(next)
      return error ? { ok: false, kind: 'invalid', error } : { ok: true, item: persisted }
    },

    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const base = baseState()
      const next = mergeCollections(base)
      next.items = base.items.filter(item => item.id !== id)
      return commit(next)
    },

    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const base = baseState()
      // 始终以存储中的最新记录演算，避免标签页持有过期副本
      const items = base.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run = createSnapshot(items, parameters, scenario)
        const next = mergeCollections(base)
        next.runs = [run, ...unionById(base.runs, current.runs)]
        const commitError = commit(next)
        return commitError
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },

    /** 按原方案、原输入集合用最新读数重新演算，生成一份新快照（旧演算保持不动） */
    recalculate(runId: string): RecalculateResult {
      if (current.role === 'reader') return { ok: false, error: '访客仅可查看已有结论。' }
      const base = baseState()
      const sourceRun = base.runs.find(run => run.id === runId) ?? current.runs.find(run => run.id === runId)
      if (!sourceRun) return { ok: false, error: '这份演算记录已经不存在。' }
      const ids = snapshotInputRefs(sourceRun).map(ref => ref.id)
      const items = base.items.filter(item => ids.includes(item.id))
      if (!items.length) return { ok: false, error: '原演算引用的读数已全部撤掉，请先回到水尺读数页重新录入。' }
      const error = validateFields(controls, sourceRun.parameters)
      if (error) return { ok: false, error }
      try {
        const run = createSnapshot(items, sourceRun.parameters, sourceRun.scenario)
        const next = mergeCollections(base)
        next.runs = [run, ...unionById(base.runs, current.runs)]
        const commitError = commit(next)
        if (commitError) return { ok: false, error: commitError }
        return { ok: true, run }
      } catch {
        return { ok: false, error: '重算未完成，请检查当前输入和参数。' }
      }
    },

    sign(runId: string, note: string): SignResult {
      if (current.role !== 'reviewer') return { ok: false, kind: 'invalid', error: '请切换到复核员后签发。' }
      if (!note.trim()) return { ok: false, kind: 'invalid', error: '请填写交接说明。' }
      const base = baseState()
      const run = base.runs.find(row => row.id === runId) ?? current.runs.find(row => row.id === runId)
      if (!run) return { ok: false, kind: 'invalid', error: '这份演算记录已经不存在。' }
      if (unionHandoffs(base.handoffs, current.handoffs).some(handoff => handoff.runId === runId)) {
        return { ok: false, kind: 'invalid', error: '这份记录已签发。' }
      }
      // 签发前最后一道新鲜度闸门：用过的读数更新或撤掉都必须先重算
      const freshness = checkFreshness(run, base.items)
      if (!freshness.fresh) return { ok: false, kind: 'stale', freshness }

      const handoff: Handoff = { runId, at: new Date().toISOString(), note: note.trim() }
      const next = mergeCollections(base)
      next.handoffs = [handoff, ...unionHandoffs(base.handoffs, current.handoffs)]
      const error = commit(next)
      return error ? { ok: false, kind: 'invalid', error } : { ok: true, handoff }
    },
  }
}

export const workspace = createWorkspace()

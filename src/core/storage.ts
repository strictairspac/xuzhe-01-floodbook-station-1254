import { meta } from './workspace'
import { normalizeState } from './concurrency'
import type { State } from './types'

export const STORAGE_KEY = meta.slug + ':workspace:v1'

export function readState(): State | undefined {
  try {
    return normalizeState(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'))
  } catch {
    return undefined
  }
}

/** 解析 storage 事件带来的原始字符串 */
export function parseStoredState(raw: string | null): State | undefined {
  if (raw === null) return undefined
  try {
    return normalizeState(JSON.parse(raw))
  } catch {
    return undefined
  }
}

export function writeState(state: State) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    return ''
  } catch {
    return '浏览器无法保存本次更改，请释放存储空间后重试，或先导出交接凭证。'
  }
}

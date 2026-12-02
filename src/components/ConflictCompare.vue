<script setup lang="ts">
import { computed } from 'vue'
import { fields } from '../domain/records'
import { rowTime } from '../core/workspace'
import { itemRev } from '../core/concurrency'
import type { ConflictReport, Item } from '../core/types'

const props = defineProps<{ conflict: ConflictReport }>()
defineEmits<{ keepFirst: []; overwrite: []; backToEdit: [] }>()

type Row = { label: string; before: string; incoming: string; diff: boolean }

function text(value: unknown) {
  return value === '' || value === undefined || value === null ? '—' : String(value)
}

function itemFields(item: Item | undefined): Array<[string, string]> {
  if (!item) return []
  return [
    ['记录名称', item.name],
    ['分组', item.group],
    ...fields.map(field => [field.label + (field.unit ? `（${field.unit}）` : ''), text(item.values[field.key])] as [string, string]),
    ['备注', item.note],
  ]
}

const rows = computed<Row[]>(() => {
  const currentEntries = itemFields(props.conflict.current)
  const incomingEntries = itemFields(props.conflict.incoming)
  const labels = incomingEntries.map(([label]) => label)
  for (const [label] of currentEntries) if (!labels.includes(label)) labels.push(label)
  const currentMap = new Map(currentEntries)
  const incomingMap = new Map(incomingEntries)
  return labels.map(label => {
    const before = props.conflict.reason === 'removed' ? '该记录已被撤掉' : text(currentMap.get(label))
    const incoming = text(incomingMap.get(label))
    return { label, before, incoming, diff: before !== incoming }
  })
})

const currentMeta = computed(() => {
  const current = props.conflict.current
  if (!current) return '共享存储中已无此记录'
  return `先保存版本 v${itemRev(current)}${current.updatedAt ? ' · ' + rowTime(current.updatedAt) : ''}`
})
const incomingMeta = computed(() => `你提交的版本（基于 v${props.conflict.baseRev ?? itemRev(props.conflict.incoming)}）`)
</script>

<template>
  <section class="conflict-panel" data-testid="conflict-dialog" role="alertdialog" aria-labelledby="conflict-title">
    <h3 id="conflict-title">同一条读数已被另一个标签页先保存</h3>
    <p class="conflict-lead">按演练协作规则，先保存的那份已经留住，不会被覆盖。请对照下面两份内容，再决定保留哪一份。</p>
    <div class="compare-cols">
      <div class="compare-col compare-first" data-testid="conflict-current">
        <header><strong>先保存的版本</strong><small>{{ currentMeta }}</small></header>
        <dl>
          <div v-for="row in rows" :key="'c-' + row.label" class="compare-row" :class="{ diff: row.diff }">
            <dt>{{ row.label }}</dt><dd>{{ row.before }}</dd>
          </div>
        </dl>
      </div>
      <div class="compare-col compare-incoming" data-testid="conflict-incoming">
        <header><strong>你刚提交的版本</strong><small>{{ incomingMeta }}</small></header>
        <dl>
          <div v-for="row in rows" :key="'i-' + row.label" class="compare-row" :class="{ diff: row.diff }">
            <dt>{{ row.label }}</dt><dd>{{ row.incoming }}</dd>
          </div>
        </dl>
      </div>
    </div>
    <p class="conflict-hint">高亮行为两份内容不一致的字段。</p>
    <div class="actions action-row conflict-actions">
      <AppButton primary data-testid="conflict-keep-first" @click="$emit('keepFirst')">保留先保存的版本</AppButton>
      <AppButton data-testid="conflict-overwrite" @click="$emit('overwrite')">对照后用我的版本覆盖</AppButton>
      <AppButton @click="$emit('backToEdit')">返回继续修改</AppButton>
    </div>
  </section>
</template>

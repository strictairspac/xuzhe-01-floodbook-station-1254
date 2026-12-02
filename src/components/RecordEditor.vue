<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { fields } from '../domain/records'
import type { ConflictReport, Item, SaveResult } from '../core/types'
import FieldInput from './FieldInput.vue'
import ConflictCompare from './ConflictCompare.vue'

const props = defineProps<{
  source: Item
  onSave: (item: Item, options?: { force?: boolean }) => SaveResult
  onRemove: (id: string) => string
}>()
const emit = defineEmits<{ close: [] }>()
const item = ref<Item>({ ...props.source, values: { ...props.source.values } })
const confirm = ref(false)
const error = ref('')
const conflict = ref<ConflictReport>()
const dialog = ref<HTMLElement>()
let previous: HTMLElement | null
onMounted(() => {
  previous = document.activeElement as HTMLElement | null
  dialog.value?.querySelector('input')?.focus()
})
onBeforeUnmount(() => { previous?.focus() })

function applySaveResult(result: SaveResult) {
  if (result.ok) {
    emit('close')
    return
  }
  if (result.kind === 'conflict') {
    conflict.value = result.conflict
    error.value = ''
    return
  }
  error.value = result.error
}

function submit() {
  error.value = ''
  applySaveResult(props.onSave(item.value))
}

function keepFirst() {
  // 后保存者对照后选择留下先保存的版本：直接关闭，列表经跨标签页同步已是该版本
  conflict.value = undefined
  emit('close')
}

function overwriteMine() {
  error.value = ''
  applySaveResult(props.onSave(item.value, { force: true }))
}

function backToEdit() {
  conflict.value = undefined
}

function remove() {
  const message = props.onRemove(item.value.id)
  if (message) error.value = message
  else emit('close')
}
</script>

<template>
  <div class="edit-layer" @keydown.esc="emit('close')">
    <section ref="dialog" class="edit-sheet" role="dialog" aria-modal="true" aria-labelledby="editor-heading">
      <div class="editor-title">
        <h2 id="editor-heading">{{ source.id ? '编辑记录' : '新增记录' }}</h2>
        <AppButton data-testid="editor-close" @click="emit('close')">关闭</AppButton>
      </div>

      <ConflictCompare v-if="conflict" :conflict="conflict" @keep-first="keepFirst" @overwrite="overwriteMine" @back-to-edit="backToEdit" />

      <form v-else class="form-grid" novalidate @submit.prevent="submit">
        <label class="field"><span>记录名称</span><input v-model="item.name" data-testid="record-name" /></label>
        <label class="field"><span>记录分组</span><input v-model="item.group" data-testid="record-group" /></label>
        <div class="form-grid compact">
          <FieldInput v-for="field in fields" :key="field.key" :field="field"
            :value="item.values[field.key] ?? ''" :data-testid="'field-' + field.key"
            @change="item.values[field.key] = $event" />
        </div>
        <label class="field"><span>备注</span><textarea v-model="item.note" rows="2" data-testid="record-note" /></label>
        <p v-if="error" class="feedback" role="alert" data-testid="editor-error">{{ error }}</p>
        <div class="actions action-row">
          <AppButton primary type="submit" data-testid="save-record">保存记录</AppButton>
          <AppButton v-if="source.id" data-testid="delete-record" @click="confirm ? remove() : (confirm = true)">{{ confirm ? '确认删除' : '删除记录' }}</AppButton>
        </div>
      </form>
    </section>
  </div>
</template>

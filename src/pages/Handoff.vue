<script setup lang="ts">
import { computed, ref } from 'vue'
import { exportHandoff } from '../core/exports'
import { checkFreshness } from '../core/concurrency'
import { meta, rowTime } from '../core/workspace'
import { useWorkspace, workspace } from '../store'
import type { FreshnessReport, FreshnessIssue, Handoff, Snapshot } from '../core/types'
import ResultPanel from '../components/ResultPanel.vue'
import SectionHead from '../components/SectionHead.vue'

const app = useWorkspace()
const selected = ref('')
const note = ref('')
const error = ref('')
const stale = ref<FreshnessReport | undefined>()

const run = computed<Snapshot | undefined>(() => app.state.runs.find(row => row.id === selected.value) ?? app.state.runs[0])
const signed = computed<Handoff | undefined>(() => app.state.handoffs.find(item => item.runId === run.value?.id))
/** 当前选中演算相对于最新读数的新鲜度（跨标签页改动会实时反映） */
const freshness = computed(() => (run.value ? checkFreshness(run.value, app.state.items) : undefined))
const showStale = computed(() => !signed.value && freshness.value && !freshness.value.fresh)

function handoffFor(runId: string) {
  return app.state.handoffs.find(item => item.runId === runId)
}

function choose(id: string) {
  selected.value = id
  note.value = ''
  error.value = ''
  stale.value = undefined
}

function sign() {
  if (!run.value) return
  const result = workspace.sign(run.value.id, note.value)
  if (result.ok) {
    error.value = ''
    stale.value = undefined
    note.value = ''
    return
  }
  if (result.kind === 'stale') {
    stale.value = result.freshness
    error.value = ''
    return
  }
  stale.value = undefined
  error.value = result.error
}

function recalc() {
  if (!run.value) return
  const result = workspace.recalculate(run.value.id)
  if (result.ok) {
    selected.value = result.run.id
    stale.value = undefined
    error.value = ''
    return
  }
  error.value = result.error
}

function exportCurrent() {
  if (run.value && signed.value) exportHandoff(run.value, signed.value)
}

function exportRow(row: Snapshot) {
  const handoff = handoffFor(row.id)
  if (handoff) exportHandoff(row, handoff)
}

function issueText(issue: FreshnessIssue) {
  if (issue.kind === 'removed') return `演算时读数 ${issue.before.height ?? '—'} cm，该记录已被撤掉`
  const height = issue.current?.values.height
  return `演算时 ${issue.before.height ?? '—'} cm，当前为 ${height ?? '—'} cm`
}
</script>

<template>
  <main>
    <SectionHead :title="meta.modules[3]" hint="检查输入快照和演算结论，签发并导出交接凭证。" />
    <div v-if="run" class="work-grid">
      <div class="result-stack">
        <section class="panel"><h2>演算历史</h2><div class="run-list">
          <div v-for="row in app.state.runs" :key="row.id" class="run-item">
            <button class="run-choice" :aria-pressed="run.id === row.id" :data-testid="'run-choice-' + row.id" @click="choose(row.id)">
              <strong>{{ row.scenario }}</strong>
              <small>{{ rowTime(row.at) }} · {{ row.inputs.length }} 条输入</small>
              <StatusPill v-if="handoffFor(row.id)" tone="good">已签发</StatusPill>
              <StatusPill v-else-if="checkFreshness(row, app.state.items).fresh" tone="neutral">输入有效</StatusPill>
              <StatusPill v-else tone="warn">读数已变动</StatusPill>
            </button>
            <AppButton v-if="handoffFor(row.id)" class="small-button run-export" data-testid="export-run"
              :disabled="app.state.role === 'reader'" @click="exportRow(row)">导出凭证</AppButton>
          </div>
        </div></section>
        <section class="panel" data-testid="voucher-panel">
          <div class="actions"><h2>交接凭证</h2><StatusPill :tone="signed ? 'good' : 'neutral'" data-testid="sign-status">{{ signed ? '已签发' : '待签发' }}</StatusPill></div>

          <template v-if="signed">
            <p class="signed-note" data-testid="signed-note">{{ signed.note }}<br /><small>{{ rowTime(signed.at) }}</small></p>
            <p class="frozen-hint" data-testid="voucher-frozen">凭证按签发时的演算快照原样封存；此后水尺读数再更新或撤掉，都不影响已签凭证的导出内容。</p>
            <div class="actions action-row">
              <AppButton primary data-testid="export-button" :disabled="app.state.role === 'reader'" @click="exportCurrent">导出凭证</AppButton>
            </div>
          </template>

          <template v-else>
            <div v-if="showStale" class="stale-warning" data-testid="stale-warning" role="alert">
              <h3>演算用过的水位读数已变动，需重算后再签发</h3>
              <ul class="stale-list">
                <li v-for="issue in (stale ?? freshness)?.issues ?? []" :key="issue.id" :data-testid="'stale-issue-' + issue.id">
                  <strong>{{ issue.name }}</strong>
                  <StatusPill :tone="issue.kind === 'removed' ? 'warn' : 'warn'">{{ issue.kind === 'removed' ? '已撤掉' : '已更新' }}</StatusPill>
                  <span>{{ issueText(issue) }}</span>
                </li>
              </ul>
              <div class="actions action-row">
                <AppButton primary data-testid="recalc-button" :disabled="app.state.role === 'reader'" @click="recalc">重新演算</AppButton>
                <RouterLink class="app-link" to="/records">去水尺读数页核对</RouterLink>
              </div>
            </div>

            <label class="field"><span>交接说明</span>
              <textarea v-model="note" rows="3" data-testid="handoff-note" :disabled="app.state.role !== 'reviewer'" placeholder="例如：东堤日班推演完成，阶段证据见演算结果，移交导演组核对。" />
            </label>
            <div class="actions action-row">
              <AppButton primary data-testid="sign-button" :disabled="app.state.role !== 'reviewer'" @click="sign">{{ meta.handoff }}</AppButton>
            </div>
            <p v-if="error" class="feedback" role="alert" data-testid="sign-error">{{ error }}</p>
            <p v-if="app.state.role !== 'reviewer'">请切换到复核员签发。</p>
          </template>
        </section>
      </div>
      <ResultPanel :result="run.result" />
    </div>
    <section v-else class="empty">暂无结果。<RouterLink class="app-link" to="/workbench">前往{{ meta.modules[2] }}</RouterLink></section>
  </main>
</template>

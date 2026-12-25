<script setup>
import { computed, ref } from 'vue';
import { EXECUTORS, MODEL_CAPABILITIES, upsertModel, removeModel, duplicateModel, assertId } from '../lib/config-engine.js';
const props = defineProps({ doc: Object, mutate: Function, notify: Function });
const query = ref(''); const newId = ref(''); const newLabel = ref('');
const rows = computed(() => Object.entries(props.doc.models).filter(([id, m]) => !query.value.trim() || [id, m.label, m.model, m.provider].some(v => String(v ?? '').toLowerCase().includes(query.value.trim().toLowerCase()))).map(([id, m]) => ({ id, ...m })));
function update(id, patch) { try { props.mutate(d => upsertModel(d, id, patch)); } catch (e) { props.notify('模型 ' + id + '：' + e.message, 'error'); } }
function add() {
  try { assertId(newId.value, '配置 ID'); if (props.doc.models[newId.value]) throw Error('配置 ID 已存在');
    props.mutate(d => upsertModel(d, newId.value, { label: newLabel.value, enabled: false, executor: 'codex', provider: '', model: '' }));
    newId.value = ''; newLabel.value = ''; props.notify('模型已添加（默认禁用，填写参数后再启用）', 'success');
  } catch (e) { props.notify(e.message, 'error'); }
}
</script>
<template>
  <el-card class="tk-card" shadow="never">
    <template #header><div class="tk-card-title"><span>模型配置</span><span class="tk-note">逐项填写模型路由与能力声明</span></div></template>
    <p class="tk-note">本项目由 DeepSeek Harness 管理会话。模型执行器决定由哪套执行器处理模型配置，不改变宿主。自动派发在“开发配置”中设置；保存本页不会启动会话。</p>
    <el-collapse style="margin:10px 0 14px"><el-collapse-item title="各字段如何使用">
      <p class="tk-note"><strong>启用 enabled：</strong>允许路由引用此配置，不代表账号或模型已验证。<br>
      <strong>显示名称 label：</strong>仅供页面识别，与供应商 ID 无关。<br>
      <strong>配置 ID：</strong>模型表内引用键，场景和预设通过 tier 引用；不是供应商或模型 ID。<br>
      <strong>模型执行器 executor：</strong>选择运行本模型会话的执行器：Codex、Claude Code 或 DSH 原生执行器。这里不选择运行宿主。<br>
      <strong>模型 ID model：</strong>填写所选程序和供应商实际接受的模型标识。<br>
      <strong>供应商 ID provider：</strong>填写所选程序使用的供应商标识；DSH 使用已登记的 provider。<br>
      <strong>可选强度 supported_reasoning：</strong>多选仅记录人工确认的支持范围；默认强度每次启动只传一个值，留空则使用程序原有设置。<br>
      <strong>能力、图像识别及擅长范围：</strong>用于场景匹配提示，是人工声明，不验证实际权限或效果。</p>
    </el-collapse-item></el-collapse>
    <div class="tk-toolbar"><el-input v-model="query" placeholder="按名称、配置 ID 或模型ID 搜索" clearable style="width:320px" /><span class="tk-note">共 {{ rows.length }} / {{ Object.keys(doc.models).length }} 项</span></div>
    <el-table :data="rows" border size="small" row-key="id" style="width:100%">
      <el-table-column type="expand" width="44">
        <template #default="{ row }">
          <div class="tk-detail-grid" style="padding:14px 18px">
            <div class="tk-field"><span>供应商 ID</span><el-input size="small" :model-value="row.provider ?? ''" @change="update(row.id, { provider: $event })" /></div>
            <div class="tk-field"><span>默认强度</span><el-input size="small" :model-value="row.reasoning ?? ''" placeholder="留空使用程序默认" @change="update(row.id, { reasoning: $event || undefined })" /></div>
            <div class="tk-field"><span>可选强度</span><el-checkbox-group :model-value="row.supported_reasoning ?? []" @change="update(row.id, { supported_reasoning: $event })"><el-checkbox v-for="lv in ['low','medium','high','xhigh']" :key="lv" :value="lv" size="small">{{ lv }}</el-checkbox></el-checkbox-group></div>
            <div class="tk-field"><span>图像识别</span><el-switch :model-value="!!row.supports_vision" @change="update(row.id, { supports_vision: $event })" /></div>
            <div class="tk-field"><span>擅长能力</span><el-checkbox-group :model-value="row.strengths ?? []" @change="update(row.id, { strengths: $event })"><el-checkbox v-for="c in MODEL_CAPABILITIES" :key="c" :value="c" size="small">{{ c }}</el-checkbox></el-checkbox-group></div>
            <div class="tk-field"><span>描述</span><el-input size="small" :model-value="row.description ?? ''" @change="update(row.id, { description: $event || undefined })" /></div>
            <div class="tk-field wide"><span>擅长范围</span><el-input type="textarea" :rows="2" :model-value="row.strengths_description ?? ''" @change="update(row.id, { strengths_description: $event || undefined })" /></div>
            <div class="tk-field wide"><span>操作</span><div><el-button size="small" @click="mutate(d => duplicateModel(d, row.id, row.id + '_copy', row.label + ' 副本'))">复制模型</el-button> <el-button size="small" type="danger" plain @click="mutate(d => removeModel(d, row.id))">删除模型</el-button></div></div>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="启用" width="72"><template #default="{ row }"><el-switch :model-value="row.enabled" @change="update(row.id, { enabled: $event })" /></template></el-table-column>
      <el-table-column label="显示名称" width="170"><template #default="{ row }"><el-input size="small" :model-value="row.label" @change="update(row.id, { label: $event })" /></template></el-table-column>
      <el-table-column label="配置 ID" width="170"><template #default="{ row }"><code>{{ row.id }}</code></template></el-table-column>
      <el-table-column label="模型执行器" width="140"><template #default="{ row }"><el-select size="small" :model-value="row.executor" @change="update(row.id, { executor: $event })" style="width:100%"><el-option v-for="e in EXECUTORS" :key="e" :label="e" :value="e" /></el-select></template></el-table-column>
      <el-table-column label="模型ID" min-width="200"><template #default="{ row }"><el-input size="small" :model-value="row.model ?? ''" @change="update(row.id, { model: $event })" /></template></el-table-column>
      <el-table-column label="设置" width="120"><template #default="{ row }"><div style="display:flex;gap:6px;justify-content:flex-start"><el-button size="small" text type="primary" @click="mutate(d => duplicateModel(d, row.id, row.id + '_copy', row.label + ' 副本'))">复制</el-button><el-button size="small" text type="danger" @click="mutate(d => removeModel(d, row.id))">删除</el-button></div></template></el-table-column>
    </el-table>
    <div class="tk-add">
      <el-input v-model="newId" placeholder="配置 ID，例如 project_claude" style="width:220px" />
      <el-input v-model="newLabel" placeholder="显示名称，例如 项目 Claude" style="width:220px" />
      <el-button type="primary" @click="add">添加模型</el-button>
      <span class="tk-note">默认保留 Codex、Claude 和 DeepSeek；新增模型先禁用，填好参数后再启用。</span>
    </div>
  </el-card>
</template>
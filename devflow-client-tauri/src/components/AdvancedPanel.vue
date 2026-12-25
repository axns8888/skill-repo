<script setup>
import { ref, watch } from 'vue';
import { parse as parseDoc, inspect as inspectDoc } from '../lib/config-engine.js';
const props = defineProps({ doc: Object, state: Object, api: Object, notify: Function, refresh: Function });
const emit = defineEmits(['replace', 'live']);
const raw = ref(JSON.stringify(props.doc, null, 2)); const rawDirty = ref(false);
const url = ref('http://127.0.0.1:19321/'); const token = ref(''); const busy = ref(false);
watch(() => props.doc, d => { if (!rawDirty.value) raw.value = JSON.stringify(d, null, 2); }, { deep: true });
function applyRaw() { try { const doc = parseDoc(raw.value); rawDirty.value = false; emit('replace', doc); props.notify('JSON 已应用到草稿，请点击保存', 'success'); } catch (e) { props.notify('JSON 校验失败：' + e.message, 'error'); } }
function checkRaw() { try { const report = inspectDoc(parseDoc(raw.value)); props.notify('校验通过：' + report.models.length + ' 模型 / ' + report.scenarios.length + ' 场景 / ' + report.presets.length + ' 方案；可用方案 ' + report.presets.filter(p => p.ready).length, 'success'); } catch (e) { props.notify('校验失败：' + e.message, 'error'); } }
function download(text, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
async function exportFile() { try { download(await props.api.exportText(), 'model-routing.json'); } catch (e) { props.notify(e.message, 'error'); } }
async function importFile(file) { if (!file) return; try { if (file.size > 128 * 1024) throw Error('文件超过128 KiB'); await props.api.importText(await file.text()); await props.refresh(); rawDirty.value = false; props.notify('配置已导入并保存（自动备份旧配置）', 'success'); } catch (e) { props.notify('导入失败：' + e.message, 'error'); } }
async function restore(name) { try { await props.api.restoreBackup(name); await props.refresh(); rawDirty.value = false; props.notify('已恢复备份 ' + name, 'success'); } catch (e) { props.notify(e.message, 'error'); } }
async function reset() { try { await props.api.resetBaseline(); await props.refresh(); rawDirty.value = false; props.notify('已恢复初始基线', 'success'); } catch (e) { props.notify(e.message, 'error'); } }
async function fetchLive() { if (!token.value.trim()) { props.notify('请输入配置页令牌（页面源码中的 TOKEN）', 'error'); return; } busy.value = true; try { const snap = await props.api.liveSnapshot(url.value.trim(), token.value.trim()); emit('live', snap); rawDirty.value = false; props.notify('已读取 19321 当前配置与项目状态（只读，未写回原配置）', 'success'); } catch (e) { props.notify('抓取失败：' + e.message, 'error'); } finally { busy.value = false; } }
</script>
<template>
  <el-card class="tk-card" shadow="never">
    <template #header><div class="tk-card-title"><span>导入 / JSON</span><span>与表格共用当前草稿</span></div></template>
    <p class="tk-note">表格、页面草稿和 JSON 使用同一份数据。JSON 修改后先应用到表格，再保存到文件。保存会检查版本是否被其他窗口修改。</p>
    <el-input type="textarea" v-model="raw" class="tk-json" :rows="18" spellcheck="false" @input="rawDirty = true" />
    <div class="tk-toolbar" style="margin-top:12px">
      <el-button type="primary" @click="applyRaw">应用 JSON 到表格</el-button><el-button @click="checkRaw">校验 JSON</el-button><el-button @click="exportFile">导出草稿</el-button>
      <el-upload :show-file-list="false" :auto-upload="false" :on-change="f => importFile(f.raw)"><el-button>导入模型表</el-button></el-upload>
    </div>
  </el-card>
  <el-card class="tk-card" shadow="never">
    <template #header><div class="tk-card-title"><span>读取 127.0.0.1:19321 当前配置</span><span>只读抓取，不修改原页面配置</span></div></template>
    <div class="tk-field"><span>页面地址</span><el-input v-model="url" /></div>
    <div class="tk-field"><span>页面令牌</span><el-input v-model="token" type="password" show-password placeholder="打开配置页源码中的 TOKEN" /></div>
    <el-button :loading="busy" @click="fetchLive">读取当前配置与项目状态</el-button>
  </el-card>
  <el-card class="tk-card" shadow="never">
    <template #header><div class="tk-card-title"><span>备份与恢复</span><span class="tk-note">目录：{{ state?.dataDir }}</span></div></template>
    <div class="tk-toolbar"><el-button @click="reset">恢复初始基线</el-button><span class="tk-note">当前版本 {{ (state?.revision ?? '').slice(0,12) }} · 基线 {{ (state?.baselineRevision ?? '').slice(0,12) }}</span></div>
    <el-table class="tk-data-table" :data="(state?.backups ?? []).map(name => ({ name }))" border size="small" v-if="(state?.backups ?? []).length">
      <el-table-column prop="name" label="备份文件" /><el-table-column label="操作" width="120"><template #default="{ row }"><el-button size="small" type="primary" link @click="restore(row.name)">恢复</el-button></template></el-table-column>
    </el-table>
    <p class="tk-note" v-else>暂无备份；每次保存都会自动备份。</p>
  </el-card>
</template>

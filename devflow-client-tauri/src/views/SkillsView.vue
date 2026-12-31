<script setup>
import { ref, computed, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../lib/api.js';

const tab = ref('manage'), inventory = ref(null), pending = ref([]);
const vpn = ref(null), network = ref(null), result = ref(null);
const busy = ref(''), error = ref(''), showLog = ref(false);
const rows = computed(() => inventory.value?.skills ?? []);
const outdated = computed(() => rows.value.filter(r => r.status === 'outdated' || r.status === 'missing'));
const current = computed(() => rows.value.filter(r => r.status === 'current'));
const missing = computed(() => rows.value.filter(r => r.status === 'missing'));
const changes = computed(() => result.value?.changes ?? []);
const targetRows = computed(() => rows.value.filter(r => pending.value.includes(r.name)));
const counts = computed(() => ({
  updated: changes.value.filter(r => r.status === 'updated').length,
  unchanged: changes.value.filter(r => r.status === 'unchanged').length,
  missing: changes.value.filter(r => r.status === 'missing').length
}));
function fmt(v) { if (!v) return '—'; const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('zh-CN', { hour12: false }); }
async function step(action, fn) {
  busy.value = action; error.value = '';
  try { return await fn(); }
  catch (e) { error.value = e.message; ElMessage.error(e.message); return null; }
  finally { busy.value = ''; }
}
const load = (refresh = false) => step(refresh ? 'check' : 'load', async () => { inventory.value = await api.skillInventory(refresh); });
function startUpdate(names) {
  if (!names.length) { ElMessage.warning('当前没有需要更新的技能'); return; }
  pending.value = [...new Set(names)]; result.value = null; vpn.value = null; network.value = null; showLog.value = false;
  tab.value = 'update';
}
const probeVpn = () => step('vpn', async () => { vpn.value = await api.skillEnvProbe('vpn'); });
const probeNetwork = () => step('network', async () => { network.value = await api.skillEnvProbe('network'); });
async function runUpdate() {
  if (!pending.value.length) { ElMessage.warning('待更新技能为空'); return; }
  const data = await step('update', () => api.skillUpdate(true));
  if (!data) return;
  result.value = data; inventory.value = data.after ?? inventory.value;
  ElMessage.success('更新已执行，请在步骤 04 核对结果');
}
onMounted(() => load(true));
</script>

<template>
  <div class="skills-page">
    <div class="tabs-bar">
      <button type="button" class="tab" :class="{ active: tab === 'manage' }" @click="tab = 'manage'">技能管理</button>
      <button type="button" class="tab" :class="{ active: tab === 'update' }" @click="tab = 'update'">技能更新<span v-if="pending.length" class="tab-count">{{ pending.length }}</span></button>
    </div>

    <div v-show="tab === 'manage'" class="tab-pane">
      <div class="stat-row">
        <div class="stat-card"><span>受管自研技能</span><strong>{{ rows.length }}</strong></div>
        <div class="stat-card warn"><span>需要更新</span><strong>{{ outdated.length }}</strong></div>
        <div class="stat-card ok"><span>已是最新</span><strong>{{ current.length }}</strong></div>
        <div class="stat-card"><span>未安装</span><strong>{{ missing.length }}</strong></div>
      </div>
      <div class="panel">
        <div class="panel-head"><h2>自研技能清单</h2>
          <div class="head-actions">
            <el-button size="small" :loading="busy === 'check'" @click="load(true)">检查最新版本</el-button>
            <el-button type="primary" size="small" :disabled="!outdated.length" @click="startUpdate(outdated.map(r => r.name))">全部更新（{{ outdated.length }}）</el-button>
          </div>
        </div>
        <p class="hint">仅显示项目自研技能；最新版本来自技能源，第三方技能不在管理与更新范围。点击单个「更新」将进入更新操作页并带入目标技能。</p>
        <div v-if="error" class="status error">{{ error }}</div>
        <el-table v-if="rows.length" :data="rows" size="small" max-height="520">
          <el-table-column label="自研技能" prop="name" min-width="230"/>
          <el-table-column label="最新版本" min-width="130"><template #default="{row}"><code>{{ row.latestVersion || '未获取' }}</code></template></el-table-column>
          <el-table-column label="本地当前版本" min-width="140"><template #default="{row}">{{ row.version || '未安装' }}</template></el-table-column>
          <el-table-column label="本地更新时间" min-width="170"><template #default="{row}">{{ fmt(row.modifiedAt) }}</template></el-table-column>
          <el-table-column label="状态" width="110"><template #default="{row}"><span class="badge" :class="row.status">{{ row.status === 'outdated' ? '需更新' : (row.status === 'current' ? '已是最新' : (row.status === 'missing' ? '未安装' : '未知')) }}</span></template></el-table-column>
          <el-table-column label="操作" width="90"><template #default="{row}"><el-button v-if="row.status === 'outdated' || row.status === 'missing'" link type="primary" size="small" @click="startUpdate([row.name])">更新</el-button><span v-else class="muted-cell">—</span></template></el-table-column>
        </el-table>
        <el-empty v-else description="暂无受管自研技能" :image-size="66"/>
      </div>
    </div>

    <div v-show="tab === 'update'" class="tab-pane">
      <div class="update-header">
        <button type="button" class="back-link" @click="tab = 'manage'">← 返回技能管理</button>
        <span class="target-line">本次目标：{{ pending.length ? pending.join('、') : '尚未选择' }}</span>
      </div>
      <div v-if="error" class="status error">{{ error }}</div>
      <div class="steps">
        <section class="step-card">
          <div class="step-head"><span class="step-no">01</span><strong>开启 VPN（虚拟网卡方式）</strong>
            <span class="badge" :class="vpn ? (vpn.ok ? 'current' : 'outdated') : ''">{{ vpn ? (vpn.ok ? '已就绪' : '未检测到') : '待检测' }}</span>
          </div>
          <p class="step-desc">请先在 VPN 客户端开启 TUN / 虚拟网卡模式（不是系统代理），否则技能源可能不可达。</p>
          <div class="step-actions"><el-button size="small" :loading="busy === 'vpn'" @click="probeVpn">检测虚拟网卡</el-button>
            <span v-if="vpn" class="step-result">{{ vpn.ok ? vpn.adapters.join('、') : '未检测到已连接的虚拟网卡' }}</span>
          </div>
        </section>
        <section class="step-card">
          <div class="step-head"><span class="step-no">02</span><strong>确认网络通畅</strong>
            <span class="badge" :class="network ? (network.ok ? 'current' : 'outdated') : ''">{{ network ? (network.ok ? '通畅' : '不通') : '待检测' }}</span>
          </div>
          <p class="step-desc">检测 Gitee、GitHub 与 npm 源的 443 端口连通性，并核对线上最新版本。</p>
          <div class="step-actions"><el-button size="small" :loading="busy === 'network'" @click="probeNetwork">检测网络</el-button>
            <el-button size="small" :loading="busy === 'check'" @click="load(true)">刷新最新版本</el-button>
            <span v-if="network" class="step-result">{{ network.results.map(r => r.target + (r.ok ? ' 通' : ' 不通')).join(' · ') }}</span>
          </div>
        </section>
        <section class="step-card">
          <div class="step-head"><span class="step-no">03</span><strong>确认待更新技能并执行</strong><span class="badge">{{ targetRows.length }} 项</span></div>
          <p class="step-desc">仅列出本次选中的待更新技能；命令固定按锁内来源执行，不接受自定义参数。</p>
          <div class="cmd-line"><code>npx skills update -y</code></div>
          <el-table v-if="targetRows.length" :data="targetRows" size="small" max-height="220">
            <el-table-column label="技能" prop="name" min-width="220"/>
            <el-table-column label="本地版本" min-width="120"><template #default="{row}">{{ row.version || '未安装' }}</template></el-table-column>
            <el-table-column label="最新版本" min-width="120"><template #default="{row}"><code>{{ row.latestVersion || '未获取' }}</code></template></el-table-column>
          </el-table>
          <div class="step-actions"><el-button type="primary" size="small" :disabled="!pending.length" :loading="busy === 'update'" @click="runUpdate">确认执行更新</el-button><span v-if="!pending.length" class="step-hint">尚未选择待更新技能，请返回「技能管理」点击单个更新或全部更新</span>
            <span v-if="vpn && !vpn.ok" class="step-hint">虚拟网卡尚未就绪，建议先完成步骤 01</span>
          </div>
        </section>
        <section v-if="result" class="step-card">
          <div class="step-head"><span class="step-no">04</span><strong>比对版本与结果确认</strong><span class="badge current">已核对</span></div>
          <p class="step-desc">已更新 {{ counts.updated }} 项 · 未变化 {{ counts.unchanged }} 项 · 未安装 {{ counts.missing }} 项。仅核对自研技能，不改动第三方技能，不自动执行仓库同步。</p>
          <el-table :data="changes" size="small" max-height="240">
            <el-table-column label="技能" prop="name" min-width="220"/>
            <el-table-column label="更新前" min-width="120"><template #default="{row}">{{ row.before || '未安装' }}</template></el-table-column>
            <el-table-column label="更新后" min-width="120"><template #default="{row}">{{ row.after || '未安装' }}</template></el-table-column>
            <el-table-column label="结果" width="100"><template #default="{row}"><span class="badge" :class="row.status === 'updated' ? 'current' : (row.status === 'missing' ? 'outdated' : '')">{{ row.status === 'updated' ? '已更新' : (row.status === 'unchanged' ? '未变化' : '未安装') }}</span></template></el-table-column>
          </el-table>
          <div class="log-block"><button type="button" class="expand-link" @click="showLog = !showLog">{{ showLog ? '收起执行输出' : '查看执行输出' }}</button>
            <pre v-if="showLog" class="log-text">{{ result.output }}</pre></div>
        </section>
      </div>
    </div>
  </div>
</template>
<style scoped>
.skills-page{display:flex;flex-direction:column;gap:16px;font-size:13px;line-height:1.6;color:var(--df-ink,#303133)}
.skills-page :deep(.el-table),.skills-page :deep(.el-button){font-size:13px}
.skills-page :deep(.el-table th.el-table__cell){font-size:12px;font-weight:600;color:var(--df-muted,#909399)}
.skills-page :deep(.el-table td.el-table__cell){font-size:13px}
.skills-page code{font-family:inherit;font-size:13px}
.tabs-bar{display:flex;gap:4px;border-bottom:1px solid var(--df-border,#e4e7ed)}.tab{border:none;background:none;padding:10px 18px;font-size:14px;color:var(--df-muted,#606266);cursor:pointer;border-bottom:2px solid transparent;transition:color .15s,border-color .15s}.tab:hover{color:var(--df-ink,#303133)}.tab.active{color:var(--df-accent,#409eff);border-bottom-color:var(--df-accent,#409eff);font-weight:600}.tab-count{margin-left:6px;font-size:11px;padding:1px 6px;border-radius:999px;background:var(--df-amber-bg,#fdf6ec);color:var(--df-amber,#e6a23c)}
.stat-row{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.stat-card{padding:14px 16px;border:1px solid var(--df-border,#ebeef5);border-radius:10px;background:var(--df-card,#fff);display:flex;flex-direction:column;gap:6px}.stat-card span{font-size:12px;color:var(--df-muted,#909399)}.stat-card strong{font-size:18px;color:var(--df-ink,#303133);font-variant-numeric:tabular-nums}.stat-card.warn strong{color:var(--df-amber,#e6a23c)}.stat-card.ok strong{color:#2e9b4f}
.panel{border:1px solid var(--df-border,#e4e7ed);border-radius:10px;padding:16px 18px;background:var(--df-card,#fff)}.panel-head{display:flex;align-items:center;justify-content:space-between;gap:12px}.panel-head h2{font-size:14px;margin:0;color:var(--df-ink,#303133);font-weight:600}.head-actions{display:flex;gap:8px}.hint{margin:8px 0 12px;font-size:12px;color:var(--df-muted,#909399)}
.muted-cell{font-size:12px;color:var(--df-muted,#c0c4cc)}.badge{font-size:11px;padding:2px 9px;border-radius:999px;background:var(--df-bg,#f5f7fa);color:var(--df-muted,#909399);white-space:nowrap}.badge.current{background:#eef9f0;color:#2e9b4f}.badge.outdated{background:var(--df-amber-bg,#fdf6ec);color:var(--df-amber,#e6a23c)}
.update-header{display:flex;align-items:center;gap:16px;padding:10px 14px;border-radius:8px;background:var(--df-bg,#f5f7fa)}.back-link{border:none;background:none;color:var(--df-accent,#409eff);font-size:13px;cursor:pointer;padding:0}.target-line{font-size:12px;color:var(--df-muted,#606266)}
.steps{display:flex;flex-direction:column;gap:12px}.step-card{border:1px solid var(--df-border,#e4e7ed);border-radius:10px;padding:15px 18px;background:var(--df-card,#fff)}.step-head{display:flex;align-items:center;gap:10px}.step-no{font-size:11px;font-weight:600;color:var(--df-accent,#409eff)}.step-head strong{font-size:14px;color:var(--df-ink,#303133);font-weight:600}.step-head .badge{margin-left:auto}
.step-desc{margin:8px 0 0;font-size:13px;line-height:1.6;color:var(--df-muted,#606266)}.step-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:12px}.step-result{font-size:12px;color:var(--df-muted,#606266)}.step-hint{font-size:12px;color:var(--df-amber,#e6a23c)}
.cmd-line{margin:12px 0;padding:8px 12px;border-radius:6px;background:var(--df-bg,#f5f7fa)}.cmd-line code{font-size:13px;color:var(--df-ink,#303133)}
.log-block{margin-top:10px}.expand-link{border:none;background:none;color:var(--df-accent,#409eff);font-size:12px;cursor:pointer;padding:4px 0}.log-text{margin:8px 0 0;padding:10px;border-radius:6px;background:var(--df-bg,#f5f7fa);font-size:12px;line-height:1.6;max-height:220px;overflow:auto;white-space:pre-wrap;word-break:break-word}
</style>

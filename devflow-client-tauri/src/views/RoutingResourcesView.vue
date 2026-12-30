<script setup>
import { computed, ref, onMounted } from 'vue';
import { ElMessageBox, ElMessage } from 'element-plus';
import { useRouter } from 'vue-router';
import { useConfigStore } from '@/stores/config';
import { useResources } from '@/stores/resources';
import { toolLabels, referenceIssues } from '@/lib/routing-resources.js';
import ProviderEditor from '@/components/ProviderEditor.vue';
const registry = useResources(), store = useConfigStore(), router = useRouter();
const selected = ref(''), query = ref(''), scope = ref('all'), editor = ref();
const tools = computed(() => Object.entries(toolLabels).map(([id,name]) => {
  const refs = Object.entries(store.doc?.models ?? {}).filter(([,m])=>m.executor===id);
  return {id,name,refs,providers:registry.rows.filter(row=>row.executors.includes(id)).length,
    available: registry.state?.tools.find(t=>t.id===id)?.available};
}));
const discovered = computed(() => registry.rows.filter(r=>!r.registered).length);
const filtered = computed(() => registry.rows.filter(row => {
  if (selected.value && !row.executors.includes(selected.value) && !row.refs.some(m=>m.executor===selected.value)) return false;
  if (scope.value === 'pending' && row.registered) return false;
  if (scope.value === 'hidden' && row.enabled) return false;
  return [row.id,row.label,row.description,...row.refs.flatMap(m=>[m.label,m.model,m.id])].some(v=>v?.toLowerCase().includes(query.value.trim().toLowerCase()));
}));
const locked = computed(()=>registry.busy || !registry.state || !!registry.error || !store.doc);
function all() {selected.value='';scope.value='all';query.value='';}
function drill(id) {selected.value = selected.value===id?'':id;query.value='';scope.value='all';}
function models(q) {router.push({path:'/models',query:q});}
async function remove(row) {
  try {await ElMessageBox.confirm(`删除「${row.label}」并清空当前模型中指向它的供应商字段？不影响历史方案和外部账号。`,'删除供应商档案？',{type:'warning',confirmButtonText:'删除档案',cancelButtonText:'取消'});} catch {return;}
  try {
    if (row.registered) await registry.save(row.id, null);
    store.mutate(doc => {
      const next = structuredClone(doc);
      for (const model of Object.values(next.models)) if (model.provider === row.id) delete model.provider;
      return next;
    });
    ElMessage.success('供应商档案已删除，请保存当前配置方案');
  } catch(e){ElMessage.error(e.message);}
}
const unbound = computed(()=>Object.entries(store.doc?.models??{}).filter(([,m])=>!registry.rows.some(r=>r.registered&&r.id===m.provider&&r.executors.includes(m.executor))));
onMounted(()=>registry.refresh());
</script>
<template>
  <div class="df-page resources">
    <header class="df-heading"><div><h1>供应商与执行工具</h1><p>不保存密钥，不更改运行端账号。</p></div>
      <div class="df-actions"><el-button icon="Refresh" :loading="registry.busy" @click="registry.refresh">重新检测</el-button><el-button type="primary" icon="Plus" :disabled="locked" @click="editor.open()">新增供应商</el-button></div>
    </header>
    <el-alert v-if="registry.error" type="error" :closable="false" :title="registry.error"/>
    <div class="df-panel scope-block">
      <div class="line"><strong>{{registry.hosts.find(h=>h.id===registry.host)?.label || registry.host}}</strong>
        <el-button link type="primary" @click="router.push('/catalog')">管理主机</el-button></div>
      <p>切换主机不影响模型分配。</p>
      <details v-if="unbound.length"><summary>{{unbound.length}} 条模型路由待核对</summary>
        <div class="line" v-for="[id,m] in unbound" :key="id"><span>{{m.label}} · {{m.provider||'未填写'}} · {{toolLabels[m.executor]}}</span><el-button link type="primary" @click="models({edit:id})">编辑模型</el-button></div>
      </details>
    </div>
    <div class="df-heading"><div>
      <h2 id="tools-title">执行工具</h2>
      <p>点选工具可筛选供应商。仅检测本机命令，不验证远端、登录或额度。</p>
    </div></div>
    <section class="tools" aria-labelledby="tools-title">
      <article v-for="t in tools" :key="t.id" class="df-panel tool" :class="{active:selected===t.id}">
        <button type="button" :aria-pressed="selected===t.id" :aria-label="`筛选 ${t.name}`" @click="drill(t.id)">
          <div class="line"><strong class="tool-name"><el-icon><component :is="t.id==='dsh'?'Connection':t.id==='codex'?'EditPen':'ChatDotRound'"/></el-icon>{{ t.name }}</strong>
            <el-tag :type="t.available ? 'success':'info'">{{registry.error||t.available===undefined?'未检测':t.available?'本机有命令':'本机未找到'}}</el-tag></div>
          <div class="metrics"><span><b>{{t.providers}}</b> 供应商</span><span><b>{{t.refs.length}}</b> 模型</span></div>
        </button>
        <div class="line actions"><el-button link type="primary" @click="models({executor:t.id})">查看模型</el-button><el-button link type="primary" icon="Plus" @click="models({create:t.id})">添加模型</el-button></div>
      </article>
    </section>
    <div class="df-heading"><div><h2>供应商档案 · {{ filtered.length }} / {{ registry.rows.length }}</h2><p>待登记项来自模型表，不代表已配置。</p></div></div>
    <section class="df-panel filters">
      <el-input v-model="query" prefix-icon="Search" clearable placeholder="搜索名称、标识或引用模型" aria-label="搜索供应商"/>
      <el-radio-group v-model="scope"><el-radio-button value="all">全部</el-radio-button><el-radio-button value="pending">待登记 {{discovered}}</el-radio-button><el-radio-button value="hidden">已隐藏</el-radio-button></el-radio-group>
      <el-button text @click="all">重置</el-button>
    </section>
    <div class="grid">
      <article v-for="row in filtered" :key="row.id" class="df-panel provider">
        <div class="line"><strong>{{ row.label }}</strong>
          <el-tag :type="!row.registered?'warning':row.enabled?'success':'info'">{{!row.registered?'待登记':row.enabled?'已登记':'已隐藏'}}</el-tag></div>
        <code>供应商ID：{{row.id}}</code>
        <div class="chips"><span v-for="key in row.executors" :key="key">{{toolLabels[key]}}</span></div>
        <p v-if="row.description">{{row.description}}</p>
        <el-alert v-if="referenceIssues(row).length" type="warning" :closable="false" title="有关联模型使用了未登记的工具，请编辑档案复核。"/>
        <p v-if="!row.registered" class="pending-note">来自模型表的 provider 引用，尚未建档。可直接编辑档案或删除，删除会同步清空引用模型的供应商字段。</p>
        <div class="line"><small>{{row.refs.length}} 个模型引用</small><el-button v-if="row.refs.length" link type="primary" @click="models({provider:row.id})">查看全部</el-button></div>
        <div class="refs"><el-button v-for="m in row.refs" :key="m.id" plain size="small" @click="models({edit:m.id})">{{m.label}}{{m.enabled?'':' · 已停用'}}</el-button></div>
        <footer class="line"><el-button :disabled="locked" link type="danger" title="删除本机档案并清空引用" @click="remove(row)">删除</el-button>
          <div class="df-actions">
            <el-button v-if="row.registered" :disabled="locked || registry.hosts.length<2" :title="registry.hosts.length<2?'请先在主机与项目中添加另一台主机':'复制到其他主机'" @click="editor.copyTo(row)">复制到主机</el-button>
            <el-button :disabled="locked" @click="editor.open(row)">编辑档案</el-button><el-button v-if="row.registered" plain type="primary" :disabled="locked || !row.enabled" @click="models({create:row.executors[0],provider:row.id})">新增模型</el-button></div>
        </footer>
      </article>
    </div>
    <el-empty v-if="!filtered.length && !registry.busy" description="没有匹配的供应商"><el-button @click="all">清除筛选</el-button></el-empty>
    <p v-if="registry.state" class="note">档案位置：{{registry.state.file}} · 仅保存手动登记项，不随模型方案导出。</p>
    <ProviderEditor ref="editor" @saved="all"/>
  </div>
</template>
<style scoped>
.tool-name{display:inline-flex;align-items:center;gap:9px}.line .tool-name .el-icon{font-size:18px;padding:7px;background:var(--df-tint);box-sizing:content-box;border-radius:9px}.tool:nth-child(2) .tool-name .el-icon{background:var(--df-violet-bg);color:var(--df-violet)}.tool:nth-child(3) .tool-name .el-icon{background:var(--df-good-bg);color:var(--df-good)}.tool button:not(.el-button):focus-visible{outline-offset:-4px;border-radius:12px}
.scope-block{padding:14px 18px;display:grid;gap:10px}.scope-block summary{font-size:13px;cursor:pointer;color:var(--df-accent)}
.resources{container-type:inline-size;color:var(--df-ink);overflow-wrap:anywhere}.tools,.grid{display:grid;gap:14px;grid-template-columns:repeat(3,minmax(0,1fr))}.tool button:not(.el-button){text-align:left;background:none;display:block;border:0;padding:18px;width:100%;color:inherit;cursor:pointer}.tool.active,.tool:hover{border-color:var(--df-accent)}.tool.active{background:var(--df-tint)}
.line,.metrics,.chips,.filters,.refs{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.line{justify-content:space-between}.line strong{font-size:16px}.line .el-icon{color:var(--df-accent);vertical-align:middle}.metrics{margin-top:14px;gap:24px;color:var(--df-muted)}.metrics b{font-size:23px;color:var(--df-ink)}.actions,footer{padding:10px 16px;border-top:1px solid var(--df-line)}
.filters{padding:12px 16px}.filters .el-input{flex:1;min-width:175px}.resources h2{font-size:17px;margin:0}.provider{display:flex;flex-direction:column;padding:17px 17px 0;gap:10px}.resources p,.resources code,.resources small{font-size:13px;color:var(--df-muted);line-height:1.6;margin:0}.note{margin-top:-6px!important}.chips span{background:var(--df-tint);color:var(--df-accent);padding:4px 8px;font-size:12px;border-radius:7px}.refs .el-button{margin:0;max-width:100%;white-space:normal;height:auto;min-height:28px}.refs{gap:6px;margin-bottom:4px}footer{margin:auto -17px 0}footer .df-actions{margin-left:auto}
.pending-note{padding:8px 10px;border-radius:7px;background:var(--df-amber-bg);color:var(--df-amber)}
@container(max-width:980px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@container(max-width:725px){.tools,.grid{grid-template-columns:minmax(0,1fr)}}
</style>

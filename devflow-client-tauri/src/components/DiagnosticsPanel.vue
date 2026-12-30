<script setup lang="ts">
import { useDisplayOrder } from '@/lib/use-display-order.js';
import { computed } from 'vue';
import { STAGES } from '@/lib/config-engine.js';
import { healthReport } from '@/lib/model-health.js';
import { ElMessage } from 'element-plus';
import { useConfigStore } from '@/stores/config';
const store = useConfigStore();
const state = computed(() => store.state);
const dev = computed(() => state.value?.autopilot || {});
const project = computed(() => store.projectOrigin?.project?.split(/[\\/]/).filter(Boolean).pop() || state.value?.project?.split(/[\\/]/).filter(Boolean).pop() || '本地工作空间');
const preset = computed(() => store.doc?.presets[store.activePreset]);
const browser = computed(() => store.doc?.scenarios.browser_operation?.browser);
const {rows:routes} = useDisplayOrder('stages',()=>STAGES.filter(stage=>store.doc?.stage_scenarios?.[stage]).map(stage => {
  const scene = store.doc!.stage_scenarios[stage];
  const tier = preset.value?.scenarios?.[scene]?.tier || preset.value?.default?.tier;
  const model = tier && store.doc?.models[tier];
  return {id:stage,stage:stage==='conductor'?'协调':stage,scene:store.doc?.scenarios[scene]?.label || scene, label:model?.label || tier || '未分配', enabled:model?.enabled};
}));
const ready = computed(()=>store.doc ? healthReport(store.doc).presets.filter(p=>p.ready).length : 0);
const scope = computed(()=>store.scope);
const scopeName = computed(()=>store.catalog.projects.find(p=>p.id===scope.value?.project)?.name || scope.value?.project);
const hostName = computed(()=>store.catalog.hosts.find(h=>h.id===scope.value?.host)?.name || scope.value?.host);
const versions = computed(()=>scope.value ? store.profiles.filter(p=>p.id.startsWith(`${scope.value.host}+${scope.value.project}+`)).sort((a,b)=>b.id.localeCompare(a.id)) : []);
const stats = computed(() => [
  {label:'模型库',value:store.models.length,info:`${store.models.filter(([,m])=>m.enabled).length} 个已启用`,icon:'Cpu',path:'/models'},
  {label:'任务场景',value:store.scenarios.length,info:'查看模型分配',icon:'Share',path:'/scenes'},
  {label:'模型方案',value:store.presets.length,info:`${ready.value} 套可编译`,icon:'Grid',path:'/stages'},
  {label:scope.value?'版本档案':'配置方案',value:scope.value?versions.value.length:store.profiles.length,info:scope.value?'查看历史版本':'管理与套用',icon:'Files',path:'/profiles'}
]);
const checks = computed(() => {
  const a=dev.value;
  return [
    ['工作区',a.taskWorkspace==='worktree'?'独立工作区':'单工作区','FolderOpened'],
    ['工作区扩展',a.worktreeDeclared?'项目已声明':a.worktreeAvailable?'可用，尚未声明':'未启用','Connection'],
    ['集成分支',a.worktreeEnabled?(a.integrationBranch||'未配置'):'单工作区不适用','Share'],
    ['自驱调度',a.declared?'项目已声明':'尚未声明','SetUp'],
    ['配置校验',a.configValid?'已通过':a.configPath?'需检查':'未登记','CircleCheck'],
    ['自动派发',a.executionEnabled?'已开启':'已关闭或不可用','Position'],
    ['浏览器执行',browser.value?.mode==='workflow'?'固定工作流 · '+(browser.value.workflow||'待填写'):browser.value?.mode==='subagent'?'指定子智能体':'当前会话','Monitor'],
    ['Orca 桥接',a.orcaAddonEnabled?'已显式开启，需附加项':'默认禁用','Link']
  ];
});
async function copy(text: string) {try {await navigator.clipboard.writeText(text); ElMessage.success('路径已复制');}catch {ElMessage.warning('无法写入剪贴板，请选中路径手动复制');}}
</script>
<template>
  <div class="df-page overview-home" v-if="state">
    <section class="project-banner">
      <template v-if="scope">
        <div class="project-caption"><span><el-icon><Monitor/></el-icon>{{hostName}}</span><b>版本工作区</b></div>
        <h1 :title="scopeName">{{scopeName}}</h1>
        <div class="project-path"><span>{{store.versionId ? store.versionId+'.json' : '尚无版本 · 来源为本机副本'}}</span></div>
        <div class="df-actions"><router-link to="/deploy" class="open-work">项目接入<el-icon><Right/></el-icon></router-link><router-link to="/profiles"><el-icon><Files/></el-icon>版本档案</router-link></div>
      </template>
      <template v-else>
      <div class="project-caption"><span><el-icon><FolderOpened/></el-icon>{{store.projectOrigin?'项目草稿':'当前项目'}}</span><b>{{ dev.taskWorkspace==='worktree'?'独立工作区':'单工作区' }}</b></div>
      <h1 :title="state.project">{{ project }}</h1>
      <div class="project-path" v-if="store.projectOrigin"><span>{{store.projectOrigin.project}}</span></div>
      <div v-else class="project-path"><span :title="state.project">{{ state.project || '选择本机项目目录，预览后写入配置' }}</span><button v-if="state.project" title="复制项目路径" @click="copy(state.project)"><el-icon><CopyDocument/></el-icon></button></div>
      <div class="df-actions">
        <router-link to="/deploy" class="open-work">项目接入<el-icon><Right/></el-icon></router-link>
        <router-link v-if="state.project" to="/execution-center">查看执行进度</router-link>
        <router-link to="/project"><el-icon><Setting/></el-icon>开发配置</router-link>
      </div>
      </template>
    </section>
    <section class="stat-nav" aria-label="配置概况">
      <router-link v-for="s in stats" :to="s.path" :key="s.path" class="df-panel stat-link"><span class="stat-icon"><el-icon><component :is="s.icon"/></el-icon></span><div><span>{{s.label}}</span><strong>{{s.value}}</strong></div><el-icon class="stat-arrow"><TopRight/></el-icon><small>{{s.info}}</small></router-link>
    </section>
    <el-alert v-if="!scope && dev.error" :title="dev.error" type="error" show-icon :closable="false"/>
    <div class="home-sections">
      <section v-if="scope" class="df-panel overview-group">
        <div class="overview-label"><h2>最近版本</h2><router-link to="/profiles">查看全部 <el-icon><ArrowRight/></el-icon></router-link></div>
        <div class="history"><router-link v-for="p in versions.slice(0,5)" :key="p.id" to="/profiles"><el-icon><Document/></el-icon><span class="version-name"><b>{{p.name}}</b><code :title="p.id+'.json'">{{p.id}}.json</code></span><el-tag v-if="p.id===store.versionId" type="success" size="small">当前</el-tag></router-link></div>
        <el-empty v-if="!versions.length" description="保存首个版本后在这里查看" :image-size="72"/>
        <p>仅展示档案内容，不代表远端运行状态。</p>
      </section>
      <section v-else-if="store.projectOrigin" class="df-panel overview-group"><div class="overview-label"><h2>项目草稿</h2><router-link to="/deploy">核对实际状态 →</router-link></div><p>当前内容从项目读取。编辑草稿不会写回目录，请预览并确认应用。</p></section>
      <section v-else class="df-panel overview-group">
        <div class="overview-label"><h2>项目环境</h2><router-link to="/project">调整配置 <el-icon><ArrowRight/></el-icon></router-link></div>
        <div class="check-list"><div v-for="[key,value,icon] in checks" :key="key"><el-icon><component :is="icon"/></el-icon><span>{{key}}</span><strong>{{value}}</strong></div></div>
        <p>显示配置状态，不代表任务正在运行。</p>
      </section>
      <section class="df-panel overview-group">
        <div class="overview-label"><h2>阶段路由</h2><router-link to="/stages">编辑方案 <el-icon><ArrowRight/></el-icon></router-link></div>
        <div class="preset-line"><el-icon><Operation/></el-icon><b>{{preset?.label || store.activePreset}}</b><span>{{store.dirty?'当前草稿':'当前方案'}}</span></div>
        <div class="routes"><router-link to="/stages" v-for="r in routes" :key="r.stage"><code>{{r.stage}}</code><span :title="r.scene">{{r.scene}}</span><b :title="r.label" :class="{unavailable:!r.enabled && r.label!=='未分配'}">{{r.label}}</b></router-link></div>
        <p v-if="!routes.length">暂无阶段映射，请先设置模型方案。</p>
      </section>
    </div>
    <details v-if="!scope && !store.projectOrigin" class="df-panel source-details"><summary>配置来源与文件路径</summary>
      <p>模型表 · {{state.shared?'共享配置':'项目配置'}} · {{state.source}}</p><code>{{state.file}}</code>
      <p>自驱调度配置</p><code>{{dev.configPath||'未登记'}}</code>
    </details>
  </div>
</template>
<style scoped>
.project-banner{border-radius:18px;position:relative;isolation:isolate;overflow:hidden;padding:26px 32px;background:radial-gradient(ellipse 46% 195% at 85% 50%,#335db7 0%,transparent 85%),linear-gradient(112deg,#112548,#193977 70%,#254884);color:#fff;box-shadow:0 6px 20px #0a28521c;}
.project-banner:after{content:"";position:absolute;inset:0 0 0 auto;width:47%;background:url("../assets/studio-stack.svg") right center/contain no-repeat;z-index:-1;}
.project-caption,.project-caption span,.project-path,.project-banner a,.overview-label,.overview-label a,.preset-line,.check-list>div,.routes a{display:flex;align-items:center;gap:8px;}
.project-caption{font-size:13px;color:#cedffd;gap:12px;} .project-caption b{border-radius:6px;font-size:12px;padding:2px 8px;color:#8debd5;background:#68dfc51a;font-weight:500;}
.project-banner h1{font-size:clamp(26px,2.3vw,36px);font-weight:650;line-height:1.3;letter-spacing:-.7px;margin:12px 0 3px;} .project-path,.project-banner h1{max-width:59%;} .project-path{color:#cee0fc;font-size:13px;} .project-path span,.project-banner h1,.routes span,.routes b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.project-path button{display:grid;place-items:center;color:inherit;border:none;background:transparent;min-width:28px;height:28px;font-size:16px;border-radius:6px;} .project-path button:hover{background:#ffffff21;color:white}
.project-banner .df-actions{margin-top:20px;gap:12px;} .project-banner a{color:#efffff;font-size:14px;border:1px solid #ffffff42;border-radius:9px;padding:0 16px;height:38px;font-weight:550;} .project-banner a:hover{background:#ffffff1c;} .project-banner a.open-work{background:#80f0d9;color:#0d3a3e;border:none;gap:15px;} .project-banner a.open-work:hover{background:#a4f9df;}
.stat-nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;} .stat-link{display:grid;grid-template-columns:40px minmax(0,1fr) auto;align-items:center;gap:0 14px;padding:18px 20px 15px;color:var(--df-ink);transition:box-shadow .16s,border-color .16s;} .stat-link:hover{color:var(--df-accent);border-color:var(--el-color-primary-light-5);box-shadow:0 4px 14px #106c6420;} .stat-icon{display:grid;place-items:center;border-radius:12px;height:40px;color:var(--df-accent);background:var(--df-tint);font-size:21px;} .stat-link:nth-child(2) .stat-icon{background:var(--df-good-bg);color:var(--df-good);} .stat-link:nth-child(3) .stat-icon{background:var(--df-violet-bg);color:var(--df-violet);} .stat-link:nth-child(4) .stat-icon{background:var(--df-amber-bg);color:var(--df-amber);} .stat-link strong{display:block;font-size:28px;line-height:1.2;font-variant-numeric:tabular-nums;} .stat-link div span,.stat-link small{font-size:13px;color:var(--df-muted);} .stat-link small{grid-column:2/4;margin-top:4px;} .stat-arrow{align-self:start;color:var(--df-muted);}
.home-sections{display:grid;grid-template-columns:minmax(0,.95fr) minmax(0,1.05fr);gap:20px;} .overview-group{padding:20px 24px;} .overview-label{justify-content:space-between;margin-bottom:13px;} .overview-label h2{font-size:17px;letter-spacing:-.3px;} .overview-label a{font-size:13px;gap:4px;min-height:30px;}
.check-list>div,.routes a{min-height:42px;gap:10px;border-bottom:1px solid var(--df-line);padding:7px 0;font-size:14px;} .check-list .el-icon{color:var(--df-muted);font-size:16px;} .check-list span{color:var(--df-muted);flex:none;} .check-list strong{font-weight:550;margin-left:auto;text-align:right;} .overview-group p{color:var(--df-muted);font-size:13px;margin-top:14px;} .preset-line{min-height:40px;border-radius:9px;padding:8px 12px;background:var(--df-tint);color:var(--df-accent);margin-bottom:5px;} .preset-line span{margin-left:auto;flex:none;font-size:12px;} .routes a{color:var(--df-ink);} .routes a:hover{color:var(--df-accent);} .routes code{font-size:12px;min-width:36px;text-align:center;padding:3px;background:var(--df-soft);color:var(--df-muted);border-radius:6px;} .routes b{font-weight:550;margin-left:auto;max-width:46%;flex-shrink:0;} .routes b.unavailable{color:var(--df-amber);}.routes b.unavailable::before{content:"停用 · ";font-weight:400;font-size:12px} .source-details{padding:15px 22px;font-size:13px;} .source-details summary{cursor:pointer;font-weight:600;} .source-details p{color:var(--df-muted);margin-top:12px;}
@media(max-width:1250px){.stat-nav{gap:10px;}.stat-link{padding:15px;gap:0 9px;grid-template-columns:34px minmax(0,1fr) auto;}.stat-icon{height:34px;font-size:18px;border-radius:9px;}.home-sections{gap:14px;}.overview-group{padding:16px;}.project-banner{padding:22px 25px;}}
@media(max-width:840px){.stat-nav{grid-template-columns:repeat(2,1fr);}.home-sections{grid-template-columns:1fr;}.project-banner:after{opacity:.5;}}
.stat-link:hover .stat-arrow{color:var(--df-accent)}.routes a:hover code{background:var(--df-tint);color:var(--df-accent)}.preset-line b{min-width:0;overflow-wrap:anywhere}
.history a{display:flex;align-items:center;gap:12px;color:var(--df-ink);border-bottom:1px solid var(--df-line);padding:11px 0}.history a:hover{color:var(--df-accent)}.history .version-name{min-width:0;flex:1;overflow-wrap:anywhere}.history .el-icon{color:var(--df-accent);font-size:19px}.history code{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12px;color:var(--df-muted);margin-top:4px}
.overview-group .overview-label h2{font-weight:650;display:flex;align-items:center;gap:9px}.overview-label h2:before{content:"";height:16px;width:4px;border-radius:4px;background:var(--df-accent)}
.project-banner .project-path{min-height:28px}.project-banner a{transition:background-color .15s}
</style>

<script setup>
import { useDisplayOrder, useSceneEntries, vSortView } from '@/lib/use-display-order.js';
import OrderGrip from '@/components/OrderGrip.vue';
import { computed, ref } from 'vue';
import { compile, scenarioSelection } from '../lib/config-engine.js';
const props = defineProps({ doc: {type:Object, required:true}, saved: String, busy: Boolean });
const emit = defineEmits(['choose']);
const compareId = ref('');
const differencesOnly = ref(true);
const effort = level => ({ low:'低', medium:'中', high:'高', xhigh:'极高', minimal:'最低', none:'关闭' })[level] || level || '程序默认';
function teamwork(team) {
  if (!team?.enabled) return '单模型';
  const kind = team.mode === 'subagent' ? '子智能体' : '团队' + (team.max_members ? ` · 最多 ${team.max_members} 人` : '');
  return kind + (team.worktree ? ' · 独立工作区' : '');
}
const {rows:cards,move:moveCard,reset:resetCards,changed:sortedCards}=useDisplayOrder('presets',()=>Object.entries(props.doc.presets).map(([id,p]) => {
  const model = props.doc.models[p.default.tier];
  let reason = '';
  try { compile(props.doc,id); } catch (e) { reason = e.message; }
  const assigned = Object.values(p.scenarios ?? {}).filter(item => item.tier).length;
  return {id,p,model,reason,assigned,depth:effort(p.default.reasoning ?? model.reasoning),team:teamwork(p.default.team)};
}));
const current = computed(() => cards.value.find(row => row.id === props.doc.active_preset));
const other = computed(() => cards.value.find(row => row.id === compareId.value));
const pair = computed(() => [current.value,other.value]);
function route(card,id) {
  try {
    const selection = scenarioSelection(props.doc,card.p,id);
    const model = props.doc.models[selection.tier];
    const source = card.p.scenarios?.[id]?.tier ? '指定' : '继承';
    return `${model.label} (${selection.tier}) · ${effort(selection.reasoning ?? model.reasoning)} · ${teamwork(selection.team)} · ${source}`;
  } catch (e) { return e.message; }
}
const scenes = useSceneEntries(() => props.doc);
const rows = computed(() => {
  if (!other.value) return [];
  const items = [
    ['配置检查',c => c.reason || '通过'], ['方案说明',c => c.p.description],
    ['默认模型', c => `${c.model.label} (${c.p.default.tier})`],
    ['执行路径',c => [c.model.executor,c.model.provider,c.model.model].filter(Boolean).join(' / ')],
    ['默认强度',c => c.depth], ['默认协作',c => c.team],
    ...scenes.value.map(([id,scene]) => [scene.label, c => route(c,id)])
  ];
  return items.map(([title,get]) => { const [a,b] = pair.value.map(get); return {title,a,b,diff:a!==b}; });
});
const visibleRows = computed(() => rows.value.filter(row => !differencesOnly.value || row.diff));
function choose(id) {
  if (!props.busy && id !== props.doc.active_preset) emit('choose',id);
  compareId.value = '';
}
</script>
<template>
  <section class="df-panel catalog">
    <div class="df-heading">
      <div><h2 id="preset-title">项目模型方案 <span>{{ cards.length }} 套</span></h2>
        <p>点选卡片修改模型草稿，保存开发配置后用于新任务。</p></div>
      <div class="df-actions"><el-button v-if="sortedCards" text icon="RefreshLeft" @click="resetCards">恢复排序</el-button><div class="picked"><el-icon><CircleCheckFilled /></el-icon>已选 · {{ current.p.label }}</div></div>
    </div>
    <div v-sort-view="moveCard" class="deck" role="radiogroup" aria-labelledby="preset-title">
      <article v-for="c in cards" :key="c.id" :data-order-id="c.id" :class="{ active: c.id === doc.active_preset }">
        <OrderGrip :label="c.p.label"/>
        <label class="body" :class="{busy}">
          <div class="title-line">
            <input type="radio" name="project-preset" :aria-label="c.p.label" :checked="doc.active_preset === c.id" :disabled="busy" @change="choose(c.id)" />
            <strong>{{ c.p.label }}</strong>
            <span v-if="c.id === saved" class="saved">已保存</span>
          </div>
          <div class="model"><el-icon><Cpu /></el-icon><b>{{ c.model.label }}</b><span>{{ c.depth }}</span></div>
          <div class="summary"><span>{{ c.team }}</span><span>{{ c.assigned ? `${c.assigned} 个场景指定模型` : `全部跟随默认` }}</span></div>
          <p :title="c.p.description">{{ c.p.description }}</p>
        </label>
        <footer>
          <el-tooltip v-if="c.reason" :content="c.reason" placement="top" :show-after="100">
            <span class="warn" tabindex="0"><el-icon><WarningFilled /></el-icon>需检查</span>
          </el-tooltip>
          <span v-else class="ok"><i/>配置通过</span>
          <el-button v-if="c.id !== doc.active_preset" :aria-label="`对比 ${c.p.label}`" link type="primary" icon="Switch" @click="differencesOnly=true;compareId=c.id">与已选对比</el-button>
          <span v-else class="selected"><el-icon><Check/></el-icon>已选中</span>
        </footer>
      </article>
    </div>
    <el-dialog append-to-body :model-value="!!other" title="对比项目模型方案" width="min(900px, 94vw)" top="6vh" @close="compareId=''">
      <template v-if="other">
        <div class="compare-bar"><span>共 {{ rows.filter(r=>r.diff).length }} 项差异 · 场景按实际分配展示</span><el-switch v-model="differencesOnly" active-text="只看差异" /></div>
        <div class="table-wrap"><table><thead><tr><th>对比项</th><th>{{ current.p.label }} · 已选</th><th>{{ other.p.label }}</th></tr></thead>
          <tbody><tr v-for="(row,i) in visibleRows" :key="i" :class="{diff:row.diff}"><th>{{row.title}}</th><td>{{row.a}}</td><td>{{row.b}}</td></tr></tbody>
        </table><el-empty v-if="!visibleRows.length" description="当前对比项没有差异" :image-size="60"/></div>
      </template>
      <template #footer><el-button @click="compareId=''">关闭</el-button><el-button v-if="other" type="primary" :disabled="busy" @click="choose(other.id)">选用此方案</el-button></template>
    </el-dialog>
  </section>
</template>
<style scoped>
.catalog{padding:20px;container-type:inline-size;color:var(--df-ink)}
h2{margin:0;font-size:17px}h2 span{margin-left:6px;font-size:13px;font-weight:400;color:var(--df-muted)}
.picked,.selected,.ok,.warn,.model,.summary,.title-line,footer,.compare-bar{display:flex;align-items:center;gap:8px}
.picked,.saved{color:var(--df-accent);background:var(--df-tint);border-radius:7px;padding:7px 11px;font-size:13px;overflow-wrap:anywhere}
.deck{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:16px}
article{position:relative;display:flex;flex-direction:column;border:1px solid var(--df-line);border-radius:12px;background:var(--df-surface);min-width:0;overflow-wrap:anywhere}
article:hover,article.active{border-color:var(--df-accent)}article.active{box-shadow:inset 0 0 0 1px var(--df-accent);background:color-mix(in srgb,var(--df-tint) 40%,var(--df-surface))}
.body{flex:1;display:block;padding:16px 16px 12px;cursor:pointer}.busy{cursor:wait}
article>.order-grip{position:absolute;right:7px;top:11px;z-index:1}.title-line{min-height:25px;padding-right:22px}.title-line strong{flex:1;font-size:16px;line-height:1.4}.saved{font-size:12px;flex:none;padding:3px 6px}
input{width:16px;height:16px;flex:none;margin:0;accent-color:var(--df-accent);cursor:inherit}article:has(input:focus-visible){outline:2px solid var(--df-accent);outline-offset:3px}
.active .model{background:var(--df-surface)}.active .title-line{color:var(--df-accent)}article:not(.active):hover{box-shadow:var(--df-lift)}.model{background:var(--df-soft);padding:10px;border-radius:7px;margin:13px 0 10px;font-size:14px}.model b{flex:1}.model span{font-size:13px;color:var(--df-muted)}.model span:before{content:"强度 · "}
.summary,footer,.compare-bar{justify-content:space-between;flex-wrap:wrap;font-size:13px}.body p{font-size:13px;color:var(--df-muted);margin:9px 0 0;line-height:1.6}
footer{border-top:1px solid var(--df-line);padding:7px 16px;min-height:45px;box-sizing:border-box}.ok{color:var(--df-muted)}.ok i{width:7px;height:7px;border-radius:50%;background:var(--df-good)}.warn{color:var(--el-color-warning-dark-2);cursor:help}.selected{color:var(--df-accent);font-weight:600}
.table-wrap{max-height:56vh;overflow:auto;margin-top:12px;border:1px solid var(--df-line);border-radius:10px}table{table-layout:fixed;width:100%;border-spacing:0;color:var(--df-ink);text-align:left;font-size:14px;line-height:1.6}th,td{padding:10px 14px;border-bottom:1px solid var(--df-line);overflow-wrap:anywhere;vertical-align:top}th:first-child{width:20%}thead th{position:sticky;top:0;background:var(--df-soft);z-index:1}.diff td:last-child{background:var(--df-tint);box-shadow:inset 2px 0 var(--el-color-primary-light-5)}
@container (max-width:850px){.deck{grid-template-columns:repeat(2,minmax(0,1fr))}}@container (max-width:565px){.deck{grid-template-columns:minmax(0,1fr)}}
</style>

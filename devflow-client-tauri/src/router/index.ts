import { createRouter, createWebHashHistory } from 'vue-router';
import VerticalLayout from '@/layouts/StudioLayout.vue';

export interface MenuItem { path: string; title: string; icon: string; }

export const menuItems: MenuItem[] = [
  { path: '/diagnostics', title: '项目状态', icon: 'Monitor' },
  { path: '/execution-center', title: '项目执行中心', icon: 'List' },
  { path: '/models', title: '模型配置', icon: 'Cpu' },
  { path: '/project', title: '开发配置', icon: 'Setting' },
  { path: '/scenes', title: '场景与模型', icon: 'Share' },
  { path: '/stages', title: '阶段与模型方案', icon: 'Grid' },
  { path: '/catalog', title: '主机与项目', icon: 'OfficeBuilding' },
  { path: '/profiles', title: '配置方案', icon: 'Files' },
  { path: '/dsh', title: 'DSH 设置', icon: 'SetUp' },
  { path: '/prompts', title: '提示词', icon: 'Collection' },
  { path: '/skills', title: '技能管理', icon: 'MagicStick' },
  { path: '/advanced', title: '导入 / JSON', icon: 'Document' },
  { path: '/resources', title: '供应商与执行工具', icon: 'Connection' },
  { path: '/deploy', title: '项目接入', icon: 'Promotion' },
  { path: '/delivery', title: '交付评估', icon: 'DataAnalysis' }
];

const router = createRouter({
  history: createWebHashHistory(),
  routes: [{
    path: '/', component: VerticalLayout, redirect: '/diagnostics',
    children: [
      { path: 'delivery', component: () => import('@/views/DeliveryView.vue'), meta: { title: '交付评估' } },
      { path:'deploy', component:()=>import('@/views/DeployView.vue'), meta:{title:'项目接入'} },
      { path: 'diagnostics', component: () => import('@/views/DiagnosticsView.vue'), meta: { title: '项目状态' } },
      { path: 'execution-center', component: () => import('@/views/ExecutionCenterView.vue'), meta: { title: '项目执行中心' } },
      { path: 'resources', component: () => import('@/views/RoutingResourcesView.vue'), meta: {title: '供应商与执行工具'} },
      { path: 'models', component: () => import('@/views/ModelsView.vue'), meta: { title: '模型配置' } },
      { path: 'project', component: () => import('@/views/ProjectView.vue'), meta: { title: '开发配置' } },
      { path: 'scenes', component: () => import('@/views/ScenesView.vue'), meta: { title: '场景与模型' } },
      { path: 'stages', component: () => import('@/views/StagesView.vue'), meta: { title: '阶段与模型方案' } },
      { path: 'catalog', component: () => import('@/views/CatalogView.vue'), meta: { title: '主机与项目' } },
      { path: 'profiles', component: () => import('@/views/ProfilesView.vue'), meta: { title: '配置方案' } },
      { path: 'dsh', component: () => import('@/views/DshView.vue'), meta: { title: 'DSH 设置' } },
      { path: 'prompts', component: () => import('@/views/PromptsView.vue'), meta: { title: '提示词' } },
      { path: 'skills', component: () => import('@/views/SkillsView.vue'), meta: { title: '技能管理' } },
      { path: 'advanced', component: () => import('@/views/AdvancedView.vue'), meta: { title: '导入 / JSON' } }
    ]
  }]
});
export default router;

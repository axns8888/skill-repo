import { createRouter, createWebHashHistory } from 'vue-router';
import VerticalLayout from '@tk/layouts/LayoutVertical/index.vue';

export interface MenuItem { path: string; title: string; icon: string; }

export const menuItems: MenuItem[] = [
  { path: '/diagnostics', title: '项目状态', icon: 'Monitor' },
  { path: '/execution-center', title: '项目执行中心', icon: 'List' },
  { path: '/models', title: '模型配置', icon: 'Cpu' },
  { path: '/project', title: '开发配置', icon: 'Setting' },
  { path: '/scenes', title: '场景&模型', icon: 'Share' },
  { path: '/stages', title: '阶段与模型方案', icon: 'Grid' },
  { path: '/catalog', title: '主机与项目', icon: 'OfficeBuilding' },
  { path: '/profiles', title: '配置方案', icon: 'Monitor' },
  { path: '/dsh', title: 'DSH 设置', icon: 'Cpu' },
  { path: '/advanced', title: '导入 / JSON', icon: 'Document' }
];

const router = createRouter({
  history: createWebHashHistory(),
  routes: [{
    path: '/', component: VerticalLayout, redirect: '/diagnostics',
    children: [
      { path: 'diagnostics', component: () => import('@/views/DiagnosticsView.vue'), meta: { title: '项目状态' } },
      { path: 'execution-center', component: () => import('@/views/ExecutionCenterView.vue'), meta: { title: '项目执行中心' } },
      { path: 'models', component: () => import('@/views/ModelsView.vue'), meta: { title: '模型配置' } },
      { path: 'project', component: () => import('@/views/ProjectView.vue'), meta: { title: '开发配置' } },
      { path: 'scenes', component: () => import('@/views/ScenesView.vue'), meta: { title: '场景&模型' } },
      { path: 'stages', component: () => import('@/views/StagesView.vue'), meta: { title: '阶段与模型方案' } },
      { path: 'catalog', component: () => import('@/views/CatalogView.vue'), meta: { title: '主机与项目' } },
      { path: 'profiles', component: () => import('@/views/ProfilesView.vue'), meta: { title: '配置方案' } },
      { path: 'dsh', component: () => import('@/views/DshView.vue'), meta: { title: 'DSH 设置' } },
      { path: 'advanced', component: () => import('@/views/AdvancedView.vue'), meta: { title: '导入 / JSON' } }
    ]
  }]
});
export default router;

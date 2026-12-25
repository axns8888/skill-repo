// 配置中心外壳最小化工具：仅保留布局组件需要的纯函数，去除后端路由/接口耦合
import { HOME_URL } from "@tk/config/index.ts";

export function getMenuLanguage(item: any): string { return typeof item === "string" ? item : (item?.meta?.title ?? item?.title ?? ""); }
export function getUrlWithParams(): string { return typeof window !== "undefined" ? window.location.hash.replace(/^#/, "") : HOME_URL; }
export function getShowStaticAndDynamicMenuList(list: any[] = []): any[] { return list.filter(item => item?.meta?.isVisible !== "1" && item?.isVisible !== "1"); }
export function getAllBreadcrumbList(list: any[] = []): Record<string, any[]> {
  const result: Record<string, any[]> = {};
  const walk = (items: any[], trail: any[]) => {
    for (const item of items) {
      const path = item?.path ?? '';
      if (!path) continue;
      const chain = [...trail, item];
      result[path] = chain;
      if (Array.isArray(item.children)) walk(item.children, chain);
    }
  };
  walk(list, []);
  return result;
}
export function findRouteChildrenByActiveMenu(list: any[] = [], activeMenu = ""): any[] {
  for (const item of list) {
    if (item?.path === activeMenu) return item.children ?? [];
    const found = findRouteChildrenByActiveMenu(item?.children ?? [], activeMenu);
    if (found.length) return found;
  }
  return [];
}

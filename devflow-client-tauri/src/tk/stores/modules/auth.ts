// 配置中心静态菜单：对接 TK-Worker 外壳的 authStore.showMenuList 契约
import { defineStore } from "pinia";

const menuItems = [
  { path: "/diagnostics", title: "项目状态" },
  { path: "/execution-center", title: "项目执行中心" },
  { path: "/models", title: "模型配置" },
  { path: "/project", title: "开发配置" },
  { path: "/scenes", title: "场景&模型" },
  { path: "/stages", title: "阶段与模型方案" },
  { path: "/catalog", title: "主机与项目" },
  { path: "/profiles", title: "配置方案" },
  { path: "/advanced", title: "导入 / JSON" }
];

const icons: Record<string, string> = {
  "/diagnostics": "Monitor",
  "/execution-center": "List",
  "/models": "Cpu",
  "/project": "Setting",
  "/scenes": "Share",
  "/stages": "Grid",
  "/catalog": "OfficeBuilding",
  "/profiles": "Files",
  "/advanced": "Document"
};

const menuTree = menuItems.map(item => ({
  path: item.path, name: item.title, component: item.path,
  meta: { title: item.title, icon: icons[item.path] ?? "Document", isVisible: "0" }, children: []
}));

const authStore = defineStore("auth", {
  state: () => ({ menuList: menuTree, recursiveMenuList: menuTree, breadcrumbList: menuTree, roleList: [], buttonList: [], loginUser: { userId: "", loginName: "", sex: "", avatar: "" } }),
  actions: { async listRouters() {}, async getLoginUserInfo() {} },
  getters: {
    getButtonList: (state: any) => state.buttonList,
    getMenuList: (state: any) => state.menuList,
    showMenuList: (state: any) => state.recursiveMenuList,
    getBreadcrumbList: (state: any) => state.breadcrumbList
  }
});

export default authStore;

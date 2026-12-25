import authLogin from "@tk/assets/json/authLogin.json";

/** 临时本地鉴权开关，仅用于没有正式验证码接口时的功能联调。 */
export const AUTH_BYPASS = String(import.meta.env.VITE_AUTH_BYPASS) === "true";

/** 是否启用后端动态菜单与动态路由注册，默认使用预注册的业务菜单。 */
export const USE_DYNAMIC_MENU = String(import.meta.env.VITE_USE_DYNAMIC_MENU) === "true";

/** 本地 Mock 登录接口使用的默认 token。 */
export const DEFAULT_TOKEN = authLogin.data.tokenValue;

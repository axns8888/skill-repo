import KoiSvgIcon from "./common/KoiSvgIcon/Index.vue";
import KoiGlobalIcon from "./common/KoiGlobalIcon/Index.vue";
import KoiScrollNav from "./common/KoiScrollNav/Index.vue";
import type { App, Component } from "vue";

const components: { [name: string]: Component } = { KoiSvgIcon, KoiGlobalIcon, KoiScrollNav };

export default {
    install(app: App) {
        Object.keys(components).forEach((key: string) => app.component(key, components[key]));
    }
};

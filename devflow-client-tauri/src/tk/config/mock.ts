/** 前端 Mock 的按目录范围配置。 */

export type MockFolder = "system" | "email" | "example";

const allFolders: MockFolder[] = ["system", "email", "example"];

/**
 * 读取 Vite 构建时注入的 Mock 目录列表。
 * 未配置时保持原有行为，继续启用全部 Mock，避免影响已有示例页面。
 */
export const getMockFolders = (): MockFolder[] => {
    if (String(import.meta.env.VITE_USE_MOCK) === "false") return [];
    const configured = String(import.meta.env.VITE_MOCK_FOLDERS ?? "")
        .split(",")
        .map(folder => folder.trim().toLowerCase())
        .filter(Boolean);
    if (configured.length === 0 || configured.includes("all")) return allFolders;
    return configured.filter((folder): folder is MockFolder => allFolders.includes(folder as MockFolder));
};

/** 判断指定目录的 Mock 是否启用。 */
export const isMockFolderEnabled = (folder: MockFolder) => getMockFolders().includes(folder);

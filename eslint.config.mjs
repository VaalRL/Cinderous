// ESLint 只開「工具決定得了」的少數規則（ADR-0437）：模組邊界、漏掉的 Promise、React hooks 相依。
// 不管風格。既有的違規列在 .github/eslint-suppressions.json，新程式碼不得再增加。
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

const APPS = ["cli", "desktop", "mobile", "website"];
const pkg = (names) => names.flatMap((n) => [`@cinderous/${n}`, `@cinderous/${n}/*`]);
const restricted = (patterns) => /** @type {["error", { patterns: any[] }]} */ (["error", { patterns }]);

const NO_APPS = { group: pkg(APPS), message: "套件與中繼不能依賴 app；app 之間也不能互相依賴。" };

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/build/**",
      "**/target/**",
      "**/.astro/**",
      "**/gen/**",
      "apps/mobile/android/**",
      "apps/mobile/ios/**",
      "apps/desktop/src-tauri/**",
      "**/*.d.ts",
    ],
  },
  {
    files: ["packages/**/*.{ts,tsx}", "apps/**/*.{ts,tsx}", "relay/**/*.ts"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { "@typescript-eslint": tseslint.plugin, "react-hooks": reactHooks },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "no-debugger": "error",
      "no-dupe-keys": "error",
      "no-self-assign": "error",
      "no-unreachable": "error",
      "no-await-in-loop": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: false }],
      "@typescript-eslint/no-var-requires": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  // 不在任何 tsconfig.json 裡的檔案（建置設定、relay 的 node 腳本）：沒有型別資訊，只跑不需要型別的規則。
  {
    files: ["**/*.config.ts", "relay/bootstrap/**/*.ts", "relay/ops/**/*.ts", "relay/src/dev-server.ts"],
    languageOptions: { parserOptions: { projectService: false } },
    rules: {
      "@typescript-eslint/no-floating-promises": "off",
      "@typescript-eslint/no-misused-promises": "off",
    },
  },
  // ── 模組邊界（現況零違規，鎖住）──
  {
    files: ["packages/core/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": restricted([
        NO_APPS,
        { group: pkg(["engine", "brand", "i18n", "theme", "relay"]), message: "core 是最底層，不能依賴其他工作區套件。" },
      ]),
    },
  },
  {
    files: ["packages/engine/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": restricted([
        NO_APPS,
        { group: pkg(["brand", "i18n", "theme"]), message: "engine 不碰介面層的套件（品牌、文案、主題）。" },
      ]),
    },
  },
  {
    files: ["packages/brand/**/*.{ts,tsx}", "packages/i18n/**/*.{ts,tsx}", "packages/theme/**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": restricted([NO_APPS, { group: pkg(["engine"]), message: "介面層的套件不依賴 engine。" }]) },
  },
  {
    files: ["relay/**/*.ts"],
    rules: { "no-restricted-imports": restricted([NO_APPS, { group: pkg(["engine", "brand", "i18n", "theme"]), message: "中繼只能依賴 core。" }]) },
  },
  ...APPS.map((app) => ({
    files: [`apps/${app}/**/*.{ts,tsx}`],
    rules: {
      "no-restricted-imports": restricted([
        { group: pkg(APPS.filter((a) => a !== app)), message: "app 之間不能互相依賴；共用的東西放到 packages/。" },
      ]),
    },
  })),
);

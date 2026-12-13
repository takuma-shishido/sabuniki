import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores(["**/dist/", "**/.wrangler/", "**/coverage/", "apps/api/drizzle/"]),

  // すべての JavaScript / TypeScript に共通のルール
  {
    files: ["**/*.{js,ts,tsx}"],
    extends: [js.configs.recommended, tseslint.configs.recommended],
  },

  // 設定ファイル（Node.js で動くもの）
  {
    files: ["*.js", "**/*.config.ts"],
    languageOptions: { globals: globals.node },
  },

  // 画面（ブラウザーで動く React）
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
    languageOptions: { globals: globals.browser },
  },

  // 書式は Prettier に任せる（ESLint と競合するルールを無効化）
  prettier,
]);

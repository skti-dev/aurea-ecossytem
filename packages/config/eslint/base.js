import js from "@eslint/js";
import tseslint from "typescript-eslint";

/**
 * Config ESLint base (flat) compartilhado do monorepo Aurea.
 * Apps/pacotes estendem via `import base from "@aurea/config/eslint/base"`.
 */
export default tseslint.config(
  { ignores: ["dist/**", "build/**", "node_modules/**", ".turbo/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }
      ]
    }
  },
  {
    // Scripts de tooling em Node (ex.: scripts/env-switch.js) usam globais do Node.
    files: ["**/scripts/**/*.{js,cjs,mjs}"],
    languageOptions: {
      globals: {
        process: "readonly",
        console: "readonly",
        require: "readonly",
        module: "writable",
        __dirname: "readonly",
        __filename: "readonly"
      }
    }
  }
);

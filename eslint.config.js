const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");
const eslintPluginPrettierRecommended = require("eslint-plugin-prettier/recommended");

module.exports = defineConfig([
  expoConfig,
  eslintPluginPrettierRecommended,
  {
    // web/ is the browser (Vite) app and has its own tooling.
    ignores: ["dist/*", "web/**", "supabase/**"],
  },
]);

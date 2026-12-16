// One flat config for the whole workspace. Each package's `lint` script runs
// `eslint src test` from its own directory, and ESLint finds this file by
// walking up. Rules are the recommended sets, with only the exceptions below.
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import pluginVue from 'eslint-plugin-vue'
import globals from 'globals'

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', 'web/server/migrations/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/essential'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
  },
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      // The code and especially the tests lean on `any` for mocks and WS payloads;
      // flagging all ~540 uses would bury real findings. Revisit deliberately.
      '@typescript-eslint/no-explicit-any': 'off',
      // Flags the `let x = default` that is then reassigned inside a try block,
      // a pattern the transaction handlers use on purpose.
      'no-useless-assignment': 'off',
      // `try { localStorage… } catch {}` is used deliberately where storage may be unavailable.
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Prefixing an argument or variable with `_` marks it as deliberately unused.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
)

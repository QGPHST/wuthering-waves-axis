import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'server/data/**',
      'data/**',
      'assets/**',
      'tests/perf/report.json',
      'test-output-*.txt',
    ],
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
    },
    rules: {
      // Existing code uses `catch {}` intentionally and exports shared globals.
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-useless-assignment': 'off',
      'no-useless-escape': 'off',
      'no-unused-vars': ['error', {
        args: 'none',
        caughtErrors: 'none',
        ignoreRestSiblings: true,
        varsIgnorePattern: '^[A-Z_]',
      }],
    },
  },
  {
    files: ['server/**/*.js', 'desktop/**/*.js', 'tests/**/*.js', 'tools/**/*.js'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
  },
  {
    files: ['**/*.mjs'],
    languageOptions: {
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },
  {
    // Browser scripts share APIs through global names (Timeline / AppTeams / ...) loaded by the HTML shell.
    files: ['js/**/*.js', 'overlay/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser },
    },
    rules: {
      'no-undef': 'off',
      'no-unused-vars': ['error', {
        args: 'none',
        caughtErrors: 'none',
        ignoreRestSiblings: true,
        varsIgnorePattern: '^(App[A-Z][A-Za-z0-9]*|[A-Z][A-Za-z0-9_]*|_)$',
      }],
    },
  },
];

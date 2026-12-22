// Lint with type information. The point is real bugs (a promise nobody waits for, a value used wrong),
// not formatting.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/', 'release/', '.mcpb-build/', 'docs/', 'bin/', 'eslint.config.js'] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-eval': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      // node:test waits for its own tests.
      '@typescript-eslint/no-floating-promises': ['error', { allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: ['test', 'after', 'beforeEach'] }] }],
      // Input from the AI or a file is `unknown`, and String(x) on it is on purpose. MCP handlers are async by contract.
      '@typescript-eslint/no-base-to-string': 'off',
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-unnecessary-type-assertion': 'off',
      // File names are cleaned of control characters, and U+FEFF / U+00A0 are matched on purpose.
      'no-control-regex': 'off',
      'no-irregular-whitespace': ['error', { skipRegExps: true }],
    },
  },
);

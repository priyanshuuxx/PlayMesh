import ts from 'typescript-eslint';
export default [
  {
    ignores: [
      'dist/**',
      'dist-server/**',
      'node_modules/**',
      '.local/**',
      'test-results/**',
      'playwright-report/**',
    ],
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: ts.parser,
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } },
    },
    rules: {
      'no-constant-condition': 'error',
      'no-dupe-else-if': 'error',
      'no-unreachable': 'error',
      'no-fallthrough': 'error',
      'no-debugger': 'error',
    },
  },
];

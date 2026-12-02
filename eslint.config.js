import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/out/**', '**/release/**', '**/node_modules/**', '**/fixtures/**'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  // Package boundary rules. Adapters may only import detector + shared.
  {
    files: ['packages/adapters/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['@devpanel/platform', '@devpanel/host', '@devpanel/profiles', '@devpanel/host-client', 'electron'] }],
    },
  },
  {
    files: ['packages/host/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['@devpanel/profiles', '@devpanel/detector', 'electron'] }],
    },
  },
  {
    files: ['packages/{shared,protocol,detector,profiles,platform,host-client}/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: ['electron'] }] },
  },
  // Only the platform package may branch on process.platform.
  {
    files: ['packages/{shared,protocol,detector,profiles,host-client}/src/**/*.ts', 'packages/adapters/**/src/**/*.ts'],
    rules: {
      'no-restricted-properties': ['error', { object: 'process', property: 'platform', message: 'Use the platform package.' }],
    },
  },
);

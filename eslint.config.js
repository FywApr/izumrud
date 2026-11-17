// @ts-check
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/.turbo/**',
      'apps/api/src/generated/**',
      'apps/web/playwright-report/**',
      'apps/web/test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2023, sourceType: 'module' },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { fixStyle: 'inline-type-imports', disallowTypeAnnotations: false },
      ],
      eqeqeq: ['error', 'always'],
      'no-console': 'error',
    },
  },
  // API (NestJS): DI требует runtime-импортов классов, поэтому consistent-type-imports выключен.
  {
    files: ['apps/api/**/*.ts'],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'off',
      // Prisma Client и прочие данные БД не должны попадать в общий пакет и во frontend.
    },
  },
  {
    files: ['apps/api/prisma/seed*.ts'],
    rules: { 'no-console': 'off' },
  },
  // Frontend
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      // Граница безопасности: во frontend запрещены серверные модули и Prisma.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@prisma/*', '**/generated/prisma/**', '@izumrud/api', '@izumrud/api/*'],
              message: 'Серверный код и Prisma Client нельзя импортировать во frontend.',
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      'apps/web/src/components/ui/**/*.tsx',
      'apps/web/src/shared/auth/*.tsx',
      'apps/web/src/test/**',
    ],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
  {
    files: [
      'apps/web/e2e/**/*.ts',
      'apps/web/*.config.ts',
      'apps/api/*.config.ts',
      'apps/api/test/**/*.ts',
    ],
    languageOptions: { globals: { ...globals.node } },
  },
  // Общий пакет: только безопасные типы/константы, без Node/серверных зависимостей.
  {
    files: ['packages/shared/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['node:*', '@prisma/*', '@nestjs/*', '@izumrud/api*', '@izumrud/web*'],
              message: 'packages/shared должен оставаться изоморфным и без серверных зависимостей.',
            },
          ],
        },
      ],
    },
  },
  prettier,
);

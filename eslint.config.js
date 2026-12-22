// @ts-check
import js from '@eslint/js';
import angular from 'angular-eslint';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Module boundaries for apps/api/src: docs/spec/architecture.md §3.1, "Depends on" column.
 * Every module may also import `config` (modules receive config as arguments, CODING_STANDARDS §10).
 * compose.ts and server.ts are the composition root and may import anything; tests may import fakes.
 * Change this table and §3.1 together.
 */
const API_MODULES = {
  http: ['traces', 'viewer', 'limits'],
  traces: ['target', 'dns', 'trace-sources', 'enrichment', 'store'],
  target: ['ip-policy'],
  'ip-policy': [],
  dns: ['ip-policy'],
  'trace-sources': ['ip-policy'],
  enrichment: [],
  store: [],
  limits: [],
  viewer: ['enrichment'],
  config: [],
};

/**
 * Fakes (fake-*.ts) are test doubles. tsconfig.build.json's exclude does not keep an imported file
 * out of dist/, so this is the guardrail: only tests, scripts/ and the composition root may import
 * one (and config still refuses TRACE_SOURCE=fake in production). It sits inside each module's rule
 * because a second `no-restricted-imports` block would replace the boundary patterns, not add to them.
 */
const FAKES_PATTERN = {
  group: ['**/fake-*'],
  message: 'Only tests, scripts/ and compose.ts may import a fake (fake-*.ts).',
};

const apiBoundaries =Object.entries(API_MODULES).map(([module, allowed]) => {
  const forbidden = Object.keys(API_MODULES).filter(
    (other) => other !== module && other !== 'config' && !allowed.includes(other),
  );
  return {
    files: [`apps/api/src/${module}/**/*.ts`],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...forbidden.map((other) => ({
              group: [`../${other}/*`],
              message: `${module}/ may not import ${other}/ (architecture.md §3.1: ${module} depends on ${allowed.join(', ') || 'nothing'}).`,
            })),
            FAKES_PATTERN,
          ],
        },
      ],
    },
  };
});

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/out-tsc/**', '**/.angular/**', '**/coverage/**', '**/node_modules/**'],
  },
  {
    files: ['**/*.ts'],
    extends: [js.configs.recommended, ...tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      // Fastify route handlers are async by convention even when they do not await.
      '@typescript-eslint/require-await': 'off',
    },
  },
  {
    files: ['apps/api/**/*.ts', 'packages/contracts/**/*.ts', 'apps/web/scripts/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
  ...apiBoundaries,
  {
    files: ['apps/web/src/**/*.ts'],
    extends: [...angular.configs.tsRecommended],
    processor: angular.processInlineTemplates,
    languageOptions: { globals: globals.browser },
    rules: {
      '@angular-eslint/directive-selector': ['error', { type: 'attribute', prefix: 'app', style: 'camelCase' }],
      '@angular-eslint/component-selector': ['error', { type: 'element', prefix: 'app', style: 'kebab-case' }],
    },
  },
  {
    files: ['apps/web/src/**/*.html'],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
);

// ESLint: a kiadás előtt elkapja a figyelmetlenségi hibákat
// (nem létező változó vagy függvény, rossz helyen hívott React hook, elírt JSX komponens).
// Csak a valódi hibák állítják meg a kiadást; a stílusjellegű észrevételek figyelmeztetések maradnak.
import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'aws/**', 'docs/**', 'supabase/**', '*.py']
  },
  js.configs.recommended,
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser }
    },
    plugins: { react, 'react-hooks': reactHooks },
    settings: { react: { version: 'detect' } },
    rules: {
      // Valódi hibák: megállítják a kiadást
      'no-undef': 'error',
      'react/jsx-no-undef': 'error',
      'react-hooks/rules-of-hooks': 'error',
      // A JSX-ben használt változókat ne jelezze feleslegesnek
      'react/jsx-uses-vars': 'error',
      'react/jsx-uses-react': 'error',
      // Észrevételek: csak figyelmeztetés
      'react-hooks/exhaustive-deps': 'warn',
      'no-unused-vars': ['warn', { args: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_' }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-useless-escape': 'warn',
      'no-constant-condition': ['warn', { checkLoops: false }]
    }
  },
  {
    // Cloudflare Pages függvények: böngészőszerű worker-környezet (fetch, Response, caches, crypto)
    files: ['functions/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.worker, ...globals.serviceworker }
    },
    rules: {
      'no-unused-vars': ['warn', { args: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_' }],
      'no-empty': ['warn', { allowEmptyCatch: true }]
    }
  },
  {
    files: ['public/sw.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'script', globals: { ...globals.serviceworker } },
    rules: { 'no-empty': ['error', { allowEmptyCatch: true }] }
  },
  {
    files: ['tests/**/*.js', '*.config.js', 'vite.config.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...globals.node, ...globals.worker } }
  }
];

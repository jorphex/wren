import eslint from '@eslint/js'
import ts from '@typescript-eslint/eslint-plugin'
import tsParser from '@typescript-eslint/parser'
import prettier from 'eslint-config-prettier'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import testingLibrary from 'eslint-plugin-testing-library'
import jest from 'eslint-plugin-jest'
import globals from 'globals'

export default [
  // Ignored dirs
  {
    ignores: ['dist/**/*', 'compiled/**/*', 'bundle/**/*']
  },
  // All files
  {
    files: ['**/*.{js,mjs,ts,tsx}', 'app/dash/Signer/ReloadSignerButton/index.jsx'],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: {
        ...globals.es2021
      }
    },
    rules: {
      ...eslint.configs.recommended.rules,
      'no-unused-vars': [
        'error',
        {
          args: 'after-used',
          ignoreRestSiblings: true,
          argsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_'
        }
      ]
    }
  },
  // Main process files and scripts
  {
    files: [
      '*.{js,mjs,ts}',
      'scripts/**/*.mjs',
      'main/**/*.{js,ts}',
      'build/**/*.js',
      'resources/**/*.{js,ts}',
      'test/*.js',
      'test/__mocks__/*.js',
      'test/e2e/**/*.js',
      'test/main/**/*.{js,ts}'
    ],
    ignores: ['resources/Components/**/*', 'resources/Hooks/**/*', 'resources/Native/**/*'],
    languageOptions: {
      globals: {
        ...globals.node
      }
    }
  },
  // Renderer process files
  {
    files: [
      'app/**/*.js',
      'app/dash/Signer/ReloadSignerButton/index.jsx',
      'resources/keyboard/**/*.js',
      'resources/Components/**/*.js',
      'resources/Hooks/**/*.js',
      'resources/Native/**/*.js',
      'resources/bridge/index.js',
      'resources/link/index.js',
      'test/app/**/*.js',
      'test/resources/Components/**/*.js',
      'test/resources/Hooks/**/*.js',
      'test/resources/Native/**/*.js'
    ],
    languageOptions: {
      globals: {
        ...globals.browser,
        global: true
      }
    }
  },
  // Renderer entry points
  {
    files: ['app/*/index.js'],
    languageOptions: {
      globals: {
        process: true
      }
    }
  },
  // TS files
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaFeatures: { modules: true },
        ecmaVersion: 'latest',
        project: './tsconfig.json'
      }
    },
    plugins: {
      '@typescript-eslint': ts
    },
    rules: {
      ...ts.configs['eslint-recommended'].rules,
      ...ts.configs.recommended.rules,
      'no-undef': 'off', // redundant - TS will fail to compile with undefined vars
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          args: 'after-used',
          ignoreRestSiblings: true,
          argsIgnorePattern: '^_',
          caughtErrors: 'none',
          destructuredArrayIgnorePattern: '^_',
          varsIgnorePattern: '^_'
        }
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-empty-function': ['error', { allow: ['arrowFunctions'] }], // allow noop arrow functions, e.g. in a method signature for ensuring a parameter defaults to a function
      '@typescript-eslint/no-require-imports': 'off', // main process remains CommonJS until its ESM migration
      '@typescript-eslint/prefer-namespace-keyword': 'off', // use ES module syntax instead of namespace
      '@typescript-eslint/no-namespace': ['error', { allowDeclarations: true }]
    }
  },
  // React / JSX files
  {
    files: [
      'app/**/*.js',
      'app/dash/Signer/ReloadSignerButton/index.jsx',
      'resources/Components/**/*.js',
      'resources/Hooks/**/*.js',
      'resources/Native/**/*.js',
      'resources/svg/index.js',
      'test/app/**/*.js',
      'test/resources/Components/**/*.js',
      'test/resources/Hooks/**/*.js',
      'test/resources/Native/**/*.js',
      'test/jest.svg.js'
    ],
    plugins: {
      react,
      'react-hooks': reactHooks
    },
    languageOptions: {
      parserOptions: {
        ecmaFeatures: {
          jsx: true
        }
      }
    },
    settings: {
      react: {
        version: 'detect'
      }
    },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs['jsx-runtime'].rules,
      ...reactHooks.configs.recommended.rules,
      'react/prop-types': 'off' // all type checking to be done in TS
    }
  },
  // Test files
  {
    files: ['test/**/*.js', '**/__mocks__/**/*.js'],
    plugins: {
      jest
    },
    languageOptions: {
      globals: {
        ...globals.jest
      }
    },
    rules: {
      ...jest.configs.recommended.rules,
      'jest/expect-expect': [
        'error',
        {
          assertFunctionNames: [
            'expect',
            'expectInvalid',
            'expectInvalidRequest',
            'expectRpcError',
            'verifyRequest'
          ]
        }
      ],
      // Legacy callback and parameterized suites intentionally use helper assertions. Keep the
      // unambiguous Jest rules enabled while those suites migrate incrementally.
      'jest/no-conditional-expect': 'off',
      'jest/no-done-callback': 'off',
      'jest/no-identical-title': 'off',
      'jest/no-standalone-expect': 'off',
      'jest/valid-expect': 'off',
      'jest/valid-title': 'off'
    }
  },
  // Components test files
  {
    files: ['test/app/**/*.js', 'test/resources/Components/**/*.js', 'app/**/__mocks__/**/*.js'],
    plugins: {
      'testing-library': testingLibrary
    },
    rules: {
      ...testingLibrary.configs['flat/react'].rules,
      'testing-library/no-debugging-utils': 'error'
    }
  },
  // Renderer/Main architectural & BrowserWindow security boundaries
  {
    files: ['app/**/*.js'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'electron',
              message: 'Renderer must use the preload bridge instead of importing electron.'
            },
            { name: 'fs', message: 'Renderer must not import Node filesystem modules.' },
            { name: 'node:fs', message: 'Renderer must not import Node filesystem modules.' },
            { name: 'child_process', message: 'Renderer must not import child_process.' },
            { name: 'node:child_process', message: 'Renderer must not import child_process.' },
            { name: 'net', message: 'Renderer must not import Node networking modules.' },
            { name: 'tls', message: 'Renderer must not import Node networking modules.' },
            { name: 'http', message: 'Renderer must not import Node networking modules.' },
            { name: 'https', message: 'Renderer must not import Node networking modules.' },
            { name: 'os', message: 'Renderer must not import Node os module.' },
            { name: 'vm', message: 'Renderer must not import Node vm module.' }
          ],
          patterns: [
            {
              // Pure data catalog (main/yearn/catalog) is the sole legacy exception; move to resources/domain/yearn if expanded.
              regex: '(^|/)main/(?!yearn/catalog$)',
              message: 'Renderer must not import main-process modules.'
            }
          ]
        }
      ]
    }
  },
  {
    files: ['main/**/*.{js,ts}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/app/**', 'app/**'],
              message: 'Main process must not import renderer modules.'
            }
          ]
        }
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "Property[key.name='webPreferences'] ObjectExpression > Property[key.name='nodeIntegration'][value.value=true]",
          message: 'BrowserWindow webPreferences must never enable nodeIntegration.'
        },
        {
          selector:
            "Property[key.name='webPreferences'] ObjectExpression > Property[key.name='contextIsolation'][value.value=false]",
          message: 'BrowserWindow webPreferences must never disable contextIsolation.'
        },
        {
          selector:
            "Property[key.name='webPreferences'] ObjectExpression > Property[key.name='sandbox'][value.value=false]",
          message: 'BrowserWindow webPreferences must never disable sandbox.'
        },
        {
          selector:
            "Property[key.name='webPreferences'] ObjectExpression > Property[key.name='webviewTag'][value.value=true]",
          message: 'BrowserWindow webPreferences must never enable webviewTag.'
        }
      ]
    }
  },
  // ensure all rules work with prettier
  prettier
]

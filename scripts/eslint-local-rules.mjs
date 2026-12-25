import path from 'node:path';

const noModuleMutableBinding = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      module:
        'Module-scope mutable binding is ambient shared state. Keep the value on the object that owns it, or pass it in.',
    },
  },
  create(context) {
    return {
      VariableDeclaration(node) {
        if (node.kind !== 'const' && ['Program', 'ExportNamedDeclaration'].includes(node.parent.type)) {
          context.report({ node, messageId: 'module' });
        }
      },
    };
  },
};

const testRunnerVariables = new Set(['NODE_ENV', 'VITEST', 'VITEST_POOL_ID', 'VITEST_WORKER_ID']);

// Reports the variable by name wherever it appears, so `env.VITEST` after
// `const env = process.env`, `const { VITEST } = process.env`, and
// `'VITEST' in process.env` count too.
const noTestRunnerBranch = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      testRunner:
        'Shipped code must behave the same under the test runner. Pass the dependency in, as the tests do with FakeGitHub, instead of reading {{name}}.',
    },
  },
  create(context) {
    const check = (node, name) => {
      if (testRunnerVariables.has(name)) {
        context.report({ node, messageId: 'testRunner', data: { name } });
      }
    };
    return {
      Identifier: (node) => check(node, node.name),
      Literal: (node) => check(node, node.value),
    };
  },
};

const typeScriptExtension = /\.[cm]?tsx?$/u;

const sourceImports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      extension:
        'Name {{specifier}} by its .js name, as the rest of the bundled source does. Only files that Node runs directly, such as build.ts, use .ts.',
      otherPackage:
        'Import another package by its package name, so its index decides what it offers, instead of {{specifier}}.',
    },
  },
  create(context) {
    const file = context.filename.replaceAll('\\', '/');
    // The package whose src holds the file, even if a folder inside it is
    // also named packages.
    const ownPackage = /^(.*?\/packages\/[^/]+\/)src\//u.exec(file)?.[1];
    const check = (source) => {
      if (source?.type !== 'Literal' || typeof source.value !== 'string' || !source.value.startsWith('.')) {
        return;
      }
      const specifier = source.value;
      if (typeScriptExtension.test(specifier)) {
        context.report({ node: source, messageId: 'extension', data: { specifier } });
      }
      const target = path.posix.join(path.posix.dirname(file), specifier);
      if (ownPackage !== undefined && !target.startsWith(ownPackage)) {
        context.report({ node: source, messageId: 'otherPackage', data: { specifier } });
      }
    };
    return {
      ExportAllDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ImportDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
    };
  },
};

const standardsPlugin = {
  meta: { name: 'standards-local', version: '1.0.0' },
  rules: {
    'no-module-mutable-binding': noModuleMutableBinding,
    'no-test-runner-branch': noTestRunnerBranch,
    'source-imports': sourceImports,
  },
};

/** @public Oxlint loads this plugin through `jsPlugins` in .oxlintrc.json, which knip reports as unused. */
// eslint-disable-next-line import/no-default-export -- Oxlint loads this one plugin object through a default export.
export default standardsPlugin;

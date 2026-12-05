import path from 'node:path';

function exportedName(node) {
  return node.type === 'Identifier' ? node.name : String(node.value);
}

const noDefaultExport = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      defaultExport: 'Use a named export so imports and refactors keep one stable symbol name.',
    },
  },
  create(context) {
    const report = (node) => context.report({ node, messageId: 'defaultExport' });

    return {
      ExportAllDeclaration(node) {
        if (node.exported !== null && exportedName(node.exported) === 'default') {
          report(node);
        }
      },
      ExportDefaultDeclaration: report,
      ExportNamedDeclaration(node) {
        if (node.specifiers.some((specifier) => exportedName(specifier.exported) === 'default')) {
          report(node);
        }
      },
    };
  },
};

const noModuleMutableBinding = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      module:
        'Module-scope mutable binding is ambient shared state. Put the value on the owning service or root model, or use Ref inside Effect.',
      exported:
        'Exported mutable binding is a global mutable singleton. Export a constructor or provide the value as a layer instead.',
    },
  },
  create(context) {
    return {
      VariableDeclaration(node) {
        if (node.kind === 'const') {
          return;
        }

        if (node.parent.type === 'Program') {
          context.report({ node, messageId: 'module' });
        } else if (node.parent.type === 'ExportNamedDeclaration' && node.parent.parent.type === 'Program') {
          context.report({ node, messageId: 'exported' });
        }
      },
    };
  },
};

// erasableSyntaxOnly already rejects enums that emit code. This rule reports
// every enum, so it also covers `declare enum` and enums in declaration files.
const noEnum = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { enum: 'Do not use TypeScript enums. Use as const objects plus union types.' },
  },
  create(context) {
    return {
      TSEnumDeclaration(node) {
        context.report({ node, messageId: 'enum' });
      },
    };
  },
};

// typescript/no-namespace and erasableSyntaxOnly both allow `declare global {}`
// and string-named `declare module 'x' {}`, so package source reports every
// module declaration here and ambient ones live in *.d.ts files.
const noModuleDeclaration = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      module:
        'Do not declare namespaces, modules or globals in application or test code. Put ambient declarations in *.d.ts files and use ES modules for runtime namespacing.',
    },
  },
  create(context) {
    return {
      TSModuleDeclaration(node) {
        if (node.parent.type !== 'TSModuleDeclaration') {
          context.report({ node, messageId: 'module' });
        }
      },
    };
  },
};

const typeScriptSourceOnly = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      source: 'First-party application source must use .ts, .mts, .cts, or .tsx so the strict compiler gate owns it.',
    },
  },
  create(context) {
    return {
      Program(node) {
        context.report({ node, messageId: 'source' });
      },
    };
  },
};

const testRunnerVariables = new Set(['NODE_ENV', 'VITEST', 'VITEST_POOL_ID', 'VITEST_WORKER_ID']);

function propertyName(node) {
  if (node.computed) {
    return node.property.type === 'Literal' ? String(node.property.value) : undefined;
  }
  return node.property.name;
}

// Reports the variable by name wherever it is read, so `env.VITEST` after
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
    const report = (node, name) => context.report({ node, messageId: 'testRunner', data: { name } });
    return {
      MemberExpression(node) {
        const { object } = node;
        const name = propertyName(node);
        if (object.type === 'MetaProperty' && object.meta.name === 'import' && object.property.name === 'meta') {
          if (name === 'vitest' || name === 'env') {
            report(node, `import.meta.${name}`);
          }
        } else if (!node.computed && testRunnerVariables.has(name)) {
          report(node, name);
        }
      },
      Literal(node) {
        if (typeof node.value === 'string' && testRunnerVariables.has(node.value)) {
          report(node, node.value);
        }
      },
      Property(node) {
        const key = node.key.type === 'Identifier' ? node.key.name : String(node.key.value);
        if (node.parent.type === 'ObjectPattern' && testRunnerVariables.has(key)) {
          report(node, key);
        }
      },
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
    'no-default-export': noDefaultExport,
    'no-enum': noEnum,
    'no-module-declaration': noModuleDeclaration,
    'no-module-mutable-binding': noModuleMutableBinding,
    'no-test-runner-branch': noTestRunnerBranch,
    'source-imports': sourceImports,
    'typescript-source-only': typeScriptSourceOnly,
  },
};

/** @public Oxlint loads this plugin through `jsPlugins` in .oxlintrc.json, which knip reports as unused. */
// eslint-disable-next-line standards/no-default-export -- Oxlint loads this one plugin object through a default export.
export default standardsPlugin;

// The web app as src/main.tsx starts it, against an in-memory GitHub with a
// signed-in account and kept profiles, so the layout test sees full pages with
// no sign-in and no network. `?signed-out` starts it with GitHub refusing the
// sign-in, which shows the sign-in page.
// `?config-repositories` gives two repositories the repotted-config topic, which
// asks which one holds the profiles. `?queued-applies` starts it with an apply
// queued two hours ago, which the header then waits to be asked to continue.
// `?assigned-variables` gives lunch/mobile and its folder shared variables, lists
// secrets lunch/api needs, and lets the App read the variables that are only
// on GitHub. lunch/infra has another value for one of them there, and lunch/app
// uses it in environments too.
// `?config-limits` keeps the config repository from having rulesets, and the App from reading its Pages site.
// `?secrets-to-enter` adds a profile that lists secrets, one of them set in every
// repository, gives it to lunch/infra, and has an earlier visit that closed before it set the longest-named one.
// With `&filler-values`, the one that is set holds the filler value in lunch/infra and lunch/app.
// `?existing-settings` has every repository hold rulesets, environments, variables, and secrets on GitHub, and
// lets the App change them.
// `?archived-hidden` leaves its archived repository out of the list, as it is until someone shows it.

import type { GitHub } from '@repotted/core';
import { render } from 'preact';

import { documentedSettings } from '../../../core/tests/support/documented-repository.js';
import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import {
  answered,
  type FakeAccount,
  FakeFleet,
  FakeGitHub,
  type FakeRepository,
  type FakeState,
  liveEnvironment,
  liveRuleset,
  record,
} from '../../../core/tests/support/fake-github.js';
import { Account } from '../../src/app/account/account.js';
import { Session } from '../../src/app/account/session.js';
import { Router } from '../../src/app/navigation/router.js';
import { browserPreferences } from '../../src/app/preferences/preferences.js';
import { browserFiles, keepFiles } from '../../src/app/storage/kept-files.js';
import { mkdir, writeFile } from '../../src/engine/files.js';
import { browserFolders } from '../../src/engine/local-folders.js';
import { dirname } from '../../src/engine/path.js';
import { App } from '../../src/views/app.js';
import { run } from '../../src/views/layout/run.js';

// A long name, as some repositories have, is what pushes a row past a phone's width.
const names = [
  'lunch/app',
  'lunch/a_repository_name_with_no_hyphens_in_it_at_all',
  'lunch/api',
  'lunch/docs',
  'trae/dotfiles',
  'trae/claude-plugins',
  'lunch/mobile',
  'lunch/infra',
];
const markedConfigNames = new URLSearchParams(location.search).has('config-repositories')
  ? new Set(['lunch/a_repository_name_with_no_hyphens_in_it_at_all', 'trae/dotfiles'])
  : new Set<string>();
// GitHub allows a topic up to 50 characters, which a filter chip has to wrap on a phone.
const longestTopic = 'an-unusually-long-github-topic-of-fifty-characters';
const topicsByName: Readonly<Record<string, readonly string[]>> = {
  'lunch/api': ['typescript', longestTopic],
  'trae/claude-plugins': ['typescript'],
};
const day = 86_400_000;
const repositories = names.map((name, index): FakeRepository => {
  // The longest push label, on the archived row, is what sorting by last push adds to a row.
  const daysSinceLastPush = name === 'trae/claude-plugins' ? 330 : index + 1;
  return {
    full_name: name,
    private: index % 2 === 0,
    archived: name === 'trae/claude-plugins',
    owner: { type: name.startsWith('trae/') ? 'User' : 'Organization' },
    permissions: { admin: true },
    topics: [...(markedConfigNames.has(name) ? ['repotted-config'] : []), ...(topicsByName[name] ?? [])],
    pushed_at: name === 'lunch/mobile' ? null : new Date(Date.now() - daysSinceLastPush * day).toISOString(),
  };
});
const longSecretName = 'APP_STORE_CONNECT_DISTRIBUTION_CERTIFICATE_PASSWORD';
const npmTokenSetAt = '2026-10-04T12:00:00Z';
const assignsVariables = new URLSearchParams(location.search).has('assigned-variables');
const asksForSecrets = new URLSearchParams(location.search).has('secrets-to-enter');
const hasExistingSettings = new URLSearchParams(location.search).has('existing-settings');
const holdsFiller = new URLSearchParams(location.search).has('filler-values');
const account: FakeAccount = {
  login: 'trae',
  // One long word, as a name or login can be, which the account menu has to wrap.
  name: 'TraeStevensWithAVeryLongNameAndNoSpaces',
  repositories,
  installations: [
    {
      id: 1,
      account: 'lunch',
      selection: 'selected',
      permissions: {
        administration: 'write',
        actions: 'write',
        contents: 'write',
        metadata: 'read',
        ...(assignsVariables || hasExistingSettings ? { actions_variables: 'write' } : {}),
        ...(asksForSecrets || hasExistingSettings ? { secrets: 'write', environments: 'write' } : {}),
      },
      repositories: repositories.filter((item) => item.full_name.startsWith('lunch/')),
    },
    {
      id: 2,
      account: 'trae',
      selection: 'all',
      permissions: { administration: 'write', metadata: 'read' },
      repositories: repositories.filter((item) => item.full_name.startsWith('trae/')),
    },
  ],
};
const paymentMethodMissing = answered(
  402,
  'Please ensure your account has a valid payment method on file to access this service.',
);
function existingEntries(): Pick<FakeState, 'rulesets' | 'environments'> {
  return {
    rulesets: [liveRuleset(1, 'Main'), liveRuleset(2, 'Releases', { target: 'tag' })],
    environments: [
      liveEnvironment('a-production-environment-with-a-long-name', {
        wait_timer: 15,
        variables: [
          { name: 'LOG_LEVEL', value: 'info' },
          { name: 'A_VARIABLE_SOMEONE_ADDED_ON_GITHUB_ITSELF', value: `sha256-${'0123456789abcdef'.repeat(20)}` },
        ],
        secrets: [
          { name: 'NPM_TOKEN', updated_at: npmTokenSetAt },
          { name: longSecretName, updated_at: npmTokenSetAt },
        ],
      }),
      liveEnvironment('staging', {
        variables: [{ name: 'LOG_LEVEL', value: 'debug' }],
        secrets: [{ name: 'NPM_TOKEN', updated_at: npmTokenSetAt }],
      }),
    ],
  };
}

const fakes = names.map((name) => {
  const labels =
    name === 'lunch/infra' ? [{ id: 1, name: 'question', color: 'd876e3', description: null, default: true }] : [];
  const github = new FakeGitHub(
    {
      account,
      labels,
      secrets: asksForSecrets || hasExistingSettings ? [{ name: 'NPM_TOKEN', updated_at: npmTokenSetAt }] : [],
      ...(hasExistingSettings ? { ...existingEntries(), settings: documentedSettings() } : {}),
      ownerType: name.startsWith('trae/') ? 'User' : 'Organization',
      variables: assignsVariables
        ? [
            { name: 'APPLE_TEAM_ID', value: name === 'lunch/infra' ? 'Q1W2E3R4T5' : 'A1B2C3D4E5' },
            { name: 'A_VARIABLE_SOMEONE_ADDED_ON_GITHUB_ITSELF', value: `sha256-${'0123456789abcdef'.repeat(20)}` },
          ]
        : [],
    },
    name,
  );
  return name === 'trae/dotfiles'
    ? github
        .fail(`GET /repos/${name}/code-scanning/ai-scan`, answered(403, 'Resource not accessible by integration'))
        .fail(`GET /repos/${name}/actions/cache/retention-limit`, paymentMethodMissing)
        .fail(`GET /repos/${name}/actions/cache/storage-limit`, paymentMethodMissing)
    : github;
});

// An empty personal repository to keep profiles in: its files from one fake, its settings from another.
const configName = 'trae/repotted-config';
const configFiles = new FakeGitRepository(configName);
const configSettings = new FakeGitHub({ account, ownerType: 'User' }, configName);
if (new URLSearchParams(location.search).has('config-limits')) {
  configSettings
    .fail(`GET /repos/${configName}/pages`, answered(403, 'Resource not accessible by integration'))
    .fail(
      `GET /repos/${configName}/rulesets`,
      answered(403, 'Upgrade to GitHub Pro or make this repository public to enable this feature.'),
    );
}
const config: GitHub = {
  request: async (method, path, body) => {
    const route = path.split('?')[0] ?? '';
    if (method === 'GET' && route === `/repos/${configName}`) {
      return Object.assign({}, await configSettings.request(method, path), await configFiles.request(method, path));
    }
    return /^\/repos\/[^/]+\/[^/]+\/(?:git|contents|compare)\//u.test(route)
      ? configFiles.request(method, path, body)
      : configSettings.request(method, path, body);
  },
};
const fleet = new FakeFleet(fakes);
// Adds a file to the config repository on GitHub, as a push from elsewhere would, to `branch` if it names one.
window.addEventListener('push-config-file', (event) => {
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- only the layout test dispatches this event, always with this detail
  const { path, text, branch } = (event as CustomEvent<{ path: string; text: string; branch?: string }>).detail;
  configFiles.write({ [path]: text }, branch === undefined ? {} : { branch });
});

const signedOut = new URLSearchParams(location.search).has('signed-out');
const configReads = {
  fail: new URLSearchParams(location.search).has('fail-first-sync'),
  refuse: false,
  pending: Promise.resolve(),
};
window.addEventListener('fail-next-sync', () => {
  configReads.fail = true;
});
window.addEventListener('hold-config', () => {
  configReads.pending = new Promise<void>((resolve) =>
    window.addEventListener('release-config', () => resolve(), { once: true }),
  );
});
window.addEventListener('refuse-config', () => {
  configReads.refuse = true;
});
window.addEventListener('accept-config', () => {
  configReads.refuse = false;
});
const pendingRead = { value: Promise.resolve() };
const holdRequests = (): void => {
  pendingRead.value = new Promise<void>((resolve) =>
    window.addEventListener('release-github', () => resolve(), { once: true }),
  );
};
if (new URLSearchParams(location.search).has('hold-github')) {
  holdRequests();
}
window.addEventListener('hold-github', holdRequests);
// Writes a file into the browser's profiles folder without a sync, as another tab could between two reads.
window.addEventListener('write-profile-file', (event) => {
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- only the layout test dispatches this event, always with this detail
  const { path, text } = (event as CustomEvent<{ path: string; text: string }>).detail;
  const file = `/profiles/browser/${path}`;
  run(mkdir(dirname(file), { recursive: true }).then(() => writeFile(file, text)));
});
function createRepository(body: unknown): unknown {
  const { name, private: isPrivate } = record(body);
  const fullName = `trae/${String(name)}`;
  if (names.includes(fullName)) {
    throw answered(422, 'Repository creation failed.: name already exists on this account');
  }
  return { full_name: fullName, private: isPrivate };
}
const github: GitHub = signedOut
  ? { request: () => Promise.reject(answered(401, 'Bad credentials')) }
  : {
      request: async (method, path, body) => {
        if (path.startsWith(`/repos/${configName}`)) {
          if (configReads.fail && path === `/repos/${configName}`) {
            configReads.fail = false;
            throw new Error('Config unavailable');
          }
          if (configReads.refuse) {
            throw new Error('Config unavailable');
          }
          await configReads.pending;
        }
        if (path !== '/user') {
          await pendingRead.value;
        }
        if (method === 'POST' && path === '/user/repos') {
          return createRepository(body);
        }
        return (path.startsWith(`/repos/${configName}`) ? config : fleet).request(method, path, body);
      },
    };
const signIn = new Account(new Session(), github);
run(signIn.load());

const { keeping, settled } = await keepFiles(
  browserFiles(() => indexedDB),
  navigator.locks,
);
await mkdir('/profiles/browser/teams', { recursive: true });
await mkdir('/profiles/browser/definitions/ruleset', { recursive: true });
await mkdir('/profiles/browser/definitions/environment', { recursive: true });
await mkdir('/profiles/browser/definitions/actions-policy', { recursive: true });
await mkdir('/profiles/browser/definitions/variable', { recursive: true });
await writeFile(
  '/profiles/browser/definitions/ruleset/Main.yaml',
  'kind: ruleset\nrulesets: [{ name: Main, target: branch, enforcement: active, rules: [{ type: pull_request, parameters: { required_approving_review_count: 1 } }] }]\n',
);
await writeFile(
  '/profiles/browser/definitions/environment/production.yaml',
  'kind: environment\nenvironments: [{ name: production, wait_timer: 15 }]\n',
);
await writeFile(
  '/profiles/browser/definitions/actions-policy/Approved.yaml',
  'kind: actions-policy\nactions_policies: [{ name: Approved, enforcement: active, rules: [{ type: restrict_action_events, parameters: { allowed_events: [push] } }] }]\n',
);
// A name and a value as long as people give them, neither with a place to wrap.
await writeFile(
  '/profiles/browser/definitions/variable/APP_STORE_CONNECT_METADATA_API_KEY_ISSUER_ID.yaml',
  `kind: variable\nvariables: [{ name: APP_STORE_CONNECT_METADATA_API_KEY_ISSUER_ID, value: ${'0123456789abcdef-'.repeat(12)} }]\n`,
);
await writeFile(
  '/profiles/browser/definitions/variable/APPLE_TEAM_ID.yaml',
  'kind: variable\nvariables: [{ name: APPLE_TEAM_ID, value: A1B2C3D4E5 }]\n',
);
await writeFile(
  '/profiles/browser/definitions/environment/app-store.yaml',
  [
    'kind: environment',
    'environments:',
    '  - name: app-store',
    '    references:',
    '      variables: [../variable/APPLE_TEAM_ID.yaml, ../variable/APP_STORE_CONNECT_METADATA_API_KEY_ISSUER_ID.yaml]',
    '    variables:',
    '      - { name: APPLE_TEAM_ID, value: Z9Y8X7W6V5 }',
    '      - { name: ASC_DEVELOPER_API_KEY_ID, value: K7EXAMPLE9 }',
    '',
  ].join('\n'),
);
for (const name of ['shared-api', 'shared-web']) {
  await writeFile(
    `/profiles/browser/${name}.yaml`,
    'references: { actions_policies: [definitions/actions-policy/Approved.yaml], rulesets: [definitions/ruleset/Main.yaml], environments: [definitions/environment/production.yaml] }\n',
  );
}
await writeFile('/profiles/browser/base.yaml', 'repository:\n  has_wiki: false\n  delete_branch_on_merge: true\n');
await writeFile(
  '/profiles/browser/teams/website.yaml',
  'repository:\n  description: Our website\n  homepage: https://example.com\n  has_projects: false\n',
);
await writeFile(
  '/profiles/browser/unfinished.yaml',
  'labels:\n  - name: unfinished\n    draft: true\n    color: invalid\n',
);
await writeFile('/profiles/browser/invalid.yaml', 'repository: [\n');
await writeFile(
  '/profiles/browser/configuration.yaml',
  'ignored: true\nrepository: { has_wiki: broken }\nlabels: [42, { name: keep, color: abcdef }]\n',
);
await writeFile(
  '/profiles/browser/unknown-keys.yaml',
  '# Keep header\nmystery: true\nrepository: { has_wiki: true, has_wikki: false }\n',
);
// Two profiles on the long name, the most a phone shows as tags, four on another, two of them gone, and one
// applied at a version the profile no longer has, so the list says its profiles changed.
localStorage.setItem(
  'repotted:repository-profiles',
  JSON.stringify({
    'lunch/a_repository_name_with_no_hyphens_in_it_at_all': { profiles: ['base.yaml', 'teams/website.yaml'] },
    'lunch/app': { profiles: ['base.yaml', 'teams/website.yaml', 'teams/mobile.yaml', 'archived.yaml'] },
    'lunch/docs': {
      profiles: ['base.yaml', 'teams/website.yaml'],
      applied: [{ profile: 'teams/website.yaml', version: 'an older version' }],
    },
  }),
);
if (assignsVariables) {
  await mkdir('/profiles/browser/repositories/lunch', { recursive: true });
  await writeFile(
    '/profiles/browser/repositories/lunch/mobile.yaml',
    'kind: repository\napply_to: lunch/mobile\nvariables: [{ name: APP_SCHEME, value: Lunchbox }]\n',
  );
  await writeFile(
    '/profiles/browser/repositories/lunch/api.yaml',
    [
      'kind: repository',
      'apply_to: lunch/api',
      `secrets: [{ name: ${longSecretName} }, { name: NPM_TOKEN }]`,
      `environments: [{ name: a-preview-environment-with-a-long-name, secrets: [{ name: ${longSecretName} }] }]`,
      '',
    ].join('\n'),
  );
  await writeFile(
    '/profiles/browser/definitions/variable/CLOUDFLARE_ACCOUNT_ID.yaml',
    'kind: variable\nvariables: [{ name: CLOUDFLARE_ACCOUNT_ID, value: 0123456789abcdef0123456789abcdef }]\n',
  );
  await writeFile(
    '/profiles/browser/ios-app.yaml',
    [
      'references:',
      '  variables: [definitions/variable/APPLE_TEAM_ID.yaml]',
      '  environments: [definitions/environment/app-store.yaml]',
      'environments:',
      '  - name: a-preview-environment-with-a-long-name',
      '    references: { variables: [definitions/variable/APPLE_TEAM_ID.yaml] }',
      '',
    ].join('\n'),
  );
  await writeFile('/profiles/browser/node-service.yaml', 'variables: [{ name: NODE_VERSION, value: "26" }]\n');
  const library = 'definitions/variable';
  localStorage.setItem(
    'repotted:repository-folders',
    JSON.stringify([
      {
        name: 'Work',
        repositories: ['lunch/mobile', 'lunch/infra'],
        profiles: [
          'base.yaml',
          'node-service.yaml',
          `${library}/APPLE_TEAM_ID.yaml`,
          `${library}/APP_STORE_CONNECT_METADATA_API_KEY_ISSUER_ID.yaml`,
        ],
      },
    ]),
  );
  localStorage.setItem(
    'repotted:repository-profiles',
    JSON.stringify({
      'lunch/mobile': { profiles: [`${library}/CLOUDFLARE_ACCOUNT_ID.yaml`, `${library}/GONE.yaml`] },
      'lunch/app': { profiles: ['ios-app.yaml'] },
      'lunch/api': { profiles: [`${library}/CLOUDFLARE_ACCOUNT_ID.yaml`], applied: [] },
    }),
  );
}
if (asksForSecrets) {
  await writeFile(
    '/profiles/browser/release.yaml',
    [
      'repository: { has_wiki: false }',
      'secrets: [{ name: NPM_TOKEN }]',
      `environments: [{ name: a-production-environment-with-a-long-name, secrets: [{ name: ${longSecretName} }] }]`,
      '',
    ].join('\n'),
  );
  localStorage.setItem(
    'repotted:repository-profiles',
    JSON.stringify({ 'lunch/infra': { profiles: ['release.yaml'] } }),
  );
  if (holdsFiller) {
    const fillers = [{ name: 'NPM_TOKEN', setAt: npmTokenSetAt }];
    localStorage.setItem('repotted:filler-secrets', JSON.stringify({ 'lunch/infra': fillers, 'lunch/app': fillers }));
  }
  await mkdir('/queue', { recursive: true });
  await writeFile(
    '/queue/closed.secrets.json',
    JSON.stringify({
      account: account.login,
      repository: 'lunch/infra',
      profileName: 'release',
      position: 1,
      changes: 2,
      secretsSet: 0,
      signInLost: false,
      secrets: [
        { name: longSecretName, environment: 'a-production-environment-with-a-long-name', mayBeWritten: false },
      ],
    }),
  );
}
if (!new URLSearchParams(location.search).has('archived-hidden')) {
  localStorage.setItem('repotted:shown-archived-repositories', JSON.stringify(['trae/claude-plugins']));
}

if (new URLSearchParams(location.search).has('queued-applies')) {
  await mkdir('/queue', { recursive: true });
  await writeFile(
    '/queue/earlier.json',
    JSON.stringify({
      account: account.login,
      queuedAt: Date.now() - 2 * 60 * 60 * 1000,
      position: 1,
      repository: 'lunch/a_repository_name_with_no_hyphens_in_it_at_all',
      profileName: 'teams/website',
      hasBegun: false,
      plan: {
        repository: 'lunch/a_repository_name_with_no_hyphens_in_it_at_all',
        desired: { repository: { has_wiki: false } },
        changes: [
          {
            section: 'repository',
            action: 'update',
            target: 'repository settings',
            fields: [{ field: 'has_wiki', from: true, to: false }],
            request: {
              method: 'PATCH',
              path: '/repos/lunch/a_repository_name_with_no_hyphens_in_it_at_all',
              body: { has_wiki: false },
            },
          },
        ],
        skipped: [],
        warnings: [],
      },
    }),
  );
}

render(
  <App
    account={signIn}
    github={github}
    preferences={browserPreferences(() => localStorage)}
    router={new Router(location, history, window)}
    keeping={keeping}
    filesKept={settled}
    folders={browserFolders(
      () => indexedDB,
      () => ('showDirectoryPicker' in window ? window.showDirectoryPicker : undefined),
      window,
    )}
  />,
  document.body,
);

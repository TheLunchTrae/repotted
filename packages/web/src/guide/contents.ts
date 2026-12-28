import type { GuidePage } from './page.js';
import { access } from './pages/access.js';
import { agents } from './pages/agents.js';
import { applying } from './pages/applying.js';
import { assigning } from './pages/assigning.js';
import { commandLine } from './pages/command-line.js';
import { firstApply } from './pages/first-apply.js';
import { howItWorks } from './pages/how-it-works.js';
import { importAndExport } from './pages/import-and-export.js';
import { introduction } from './pages/introduction.js';
import { jsonOutput } from './pages/json-output.js';
import { keepingProfiles } from './pages/keeping-profiles.js';
import { profileFile } from './pages/profile-file.js';
import { profiles } from './pages/profiles.js';
import { repositories } from './pages/repositories.js';
import { sharedDefinitions } from './pages/shared-definitions.js';
import { troubleshooting } from './pages/troubleshooting.js';
import { variablesAndSecrets } from './pages/variables-and-secrets.js';

export interface GuideGroup {
  readonly title: string;
  readonly pages: readonly GuidePage[];
}

/** The guide's pages in reading order, which the links to the previous and next page follow. */
export const guideGroups: readonly GuideGroup[] = [
  { title: 'Start here', pages: [introduction, howItWorks, firstApply] },
  {
    title: 'Use Repotted',
    pages: [
      access,
      keepingProfiles,
      repositories,
      profiles,
      assigning,
      applying,
      sharedDefinitions,
      variablesAndSecrets,
      importAndExport,
      troubleshooting,
    ],
  },
  { title: 'Reference', pages: [profileFile, commandLine, agents, jsonOutput] },
];

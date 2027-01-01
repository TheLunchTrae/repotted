import type { GuidePage } from '../page.js';
import { CodeBlock, GuideLink, Ui } from '../parts.js';

export const importAndExport: GuidePage = {
  slug: 'import-and-export',
  title: 'Import and export',
  summary: 'Export a profile as a YAML file, import one, or apply a file once without saving it as a profile.',
  sections: [
    {
      id: 'export',
      title: 'Export a profile',
      body: (
        <>
          <p>
            The file holds everything the profile needs, including the reusable rulesets, environments, policies, and
            variables it links to. It holds the profile as you last saved it, with the values of variables and only the
            names of secrets.
          </p>
        </>
      ),
    },
    {
      id: 'import',
      title: 'Import a profile',
      body: (
        <>
          <p>
            If the profile brings reusable definitions, <Ui>Save as reusable</Ui> adds them to your libraries, and{' '}
            <Ui>Keep in the profile</Ui> writes their settings into it.
          </p>
          <p>
            An import never replaces a file you have. The <Ui>Rulesets</Ui> page also takes the JSON file that GitHub's
            own <strong>Export ruleset</strong> downloads.
          </p>
        </>
      ),
    },
    {
      id: 'once',
      title: 'Apply a file once',
      body: (
        <>
          <p>
            To use a file on a repository without keeping it, open the repository, or select several, and click{' '}
            <Ui>Import</Ui> under <Ui>Change settings once</Ui>. Its settings become the one-off edits of an apply,
            which you{' '}
            <GuideLink to="applying" part="review">
              review
            </GuideLink>{' '}
            as usual. Nothing is added to your profiles.
          </p>
        </>
      ),
    },
    {
      id: 'choose-for-others',
      title: 'Set the default for people who import it',
      body: (
        <>
          <p>
            If you give a file to others, it can say which of the two choices starts out selected. Add{' '}
            <code>keep_bundled</code> at the top level, as <code>reusable</code> or <code>inside</code>:
          </p>
          <CodeBlock label="A profile file that sets keep_bundled">{`
keep_bundled: reusable
references:
  rulesets:
    - ../definitions/ruleset/Main.yaml
bundled:
  ../definitions/ruleset/Main.yaml:
    kind: ruleset
    rulesets:
      - name: Main
        enforcement: active
`}</CodeBlock>
        </>
      ),
    },
  ],
};

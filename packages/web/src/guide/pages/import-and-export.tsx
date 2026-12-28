import type { GuidePage } from '../page.js';
import { CodeBlock, GuideLink, Steps, Ui } from '../parts.js';

export const importAndExport: GuidePage = {
  slug: 'import-and-export',
  title: 'Import and export',
  summary: 'Export a profile as a YAML file, import one, or apply a file once without saving it as a profile.',
  sections: [
    {
      id: 'export',
      title: 'Export a profile',
      body: (
        <p>
          Open a profile, or a reusable definition, and click <Ui>Export</Ui>. The file holds everything it needs,
          including the reusable rulesets, environments, policies, and variables it links to. It's YAML, so you can read
          it and edit it. Save first: the file holds the profile as you last saved it. It includes the values of
          variables, and only the names of secrets.
        </p>
      ),
    },
    {
      id: 'import',
      title: 'Import one',
      body: (
        <>
          <Steps>
            <li>
              Click <Ui>Import</Ui> on the page for its kind: <Ui>Profiles</Ui> for a profile, <Ui>Rulesets</Ui> for a
              ruleset, and so on.
            </li>
            <li>
              If the profile brings reusable definitions, choose <Ui>Save as reusable</Ui> to add them to your
              libraries, or <Ui>Keep in the profile</Ui> to write their settings into it. Then click <Ui>Continue</Ui>.
            </li>
            <li>
              The file opens in the editor, marked <Ui>Not saved yet</Ui>. Name it, look it over, and click{' '}
              <Ui>Save</Ui>.
            </li>
          </Steps>
          <p>
            An import never replaces a file you have. The <Ui>Rulesets</Ui> page also takes the JSON file that GitHub's
            own <strong>Export ruleset</strong> downloads. A file can be at most 1 MB.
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

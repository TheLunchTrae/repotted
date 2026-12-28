import type { GuidePage } from '../page.js';
import { GuideLink, Note, Steps, Table, Ui } from '../parts.js';

export const variablesAndSecrets: GuidePage = {
  slug: 'variables-and-secrets',
  title: 'Variables and secrets',
  summary: 'Manage the values of GitHub Actions variables, list the secrets a repository needs, and set missing ones.',
  sections: [
    {
      id: 'the-difference',
      title: 'Variables compared with secrets',
      body: (
        <>
          <Table headings={['', 'Variable', 'Secret']}>
            <tr>
              <td>For</td>
              <td>Values anyone may see, such as a team ID or a version.</td>
              <td>Passwords, tokens, and keys.</td>
            </tr>
            <tr>
              <td>Repotted keeps</td>
              <td>The name and the value.</td>
              <td>The name only. Never the value.</td>
            </tr>
            <tr>
              <td>GitHub shows it</td>
              <td>In its settings and in workflow logs.</td>
              <td>To nobody, once it's set.</td>
            </tr>
            <tr>
              <td>Applying a profile</td>
              <td>Sets it.</td>
              <td>Says whether it's missing, and lets you enter it.</td>
            </tr>
          </Table>
          <Note>
            <p>
              <strong>Never put a secret in a variable.</strong> Repotted asks when a value looks like a well-known kind
              of token, but it can't recognize every one.
            </p>
          </Note>
        </>
      ),
    },
    {
      id: 'share-a-variable',
      title: 'Share a variable',
      body: (
        <>
          <Steps>
            <li>
              Open <Ui>Variables</Ui> and click <Ui>New variable</Ui>. Enter its name and value, and click{' '}
              <Ui>Create</Ui>.
            </li>
            <li>
              Go back to the list with <Ui>All variables</Ui>, and select the box beside the variable. In the panel,
              choose under <Ui>Add to</Ui> who gets it: a folder, a repository, or a reusable environment. Click{' '}
              <Ui>Add</Ui>.
            </li>
            <li>Review and apply, as for a profile.</li>
          </Steps>
          <p>
            You can also link it in a profile, on its <Ui>Variables</Ui> tab, with <Ui>Use a shared variable</Ui>. A
            value that only one profile needs can be typed right there, with <Ui>New variable</Ui>.
          </p>
        </>
      ),
    },
    {
      id: 'change-a-variable',
      title: 'Change its value everywhere',
      body: (
        <>
          <p>
            Open the shared variable, change its value, and save. Repotted looks up each repository and environment that
            gets it, and shows the value there now beside the new one. Select where to write it, and click{' '}
            <Ui>Update N repositories</Ui>. Only that variable is written. Repositories of owners you don't show aren't
            included, nor are hidden ones unless <Ui>Show hidden</Ui> is on.
          </p>
          <p>
            A place where someone set another value on GitHub starts deselected, so you don't overwrite it by accident.
            So does a place that doesn't have the variable yet: select it to add it there. A row you can't select says
            why.
          </p>
        </>
      ),
    },
    {
      id: 'which-value',
      title: 'See which value a repository gets',
      body: (
        <>
          <p>
            A repository's panel lists its variables with the value that wins and where it comes from. The repository's
            own settings win over variables you add to it, and those win over its profiles and its folder.
          </p>
          <p>
            <Ui>Show variables only on GitHub</Ui> reads the ones that nothing in Repotted sets. <Ui>Make shared</Ui>{' '}
            beside one starts a shared variable from it.
          </p>
          <p>
            A variable of an environment wins over the repository's variable of the same name, for jobs that use the
            environment.
          </p>
        </>
      ),
    },
    {
      id: 'remove-a-variable',
      title: 'Stop using a variable',
      body: (
        <>
          <p>
            Taking a variable out of a profile, folder, or repository leaves it on GitHub, unless the repository has{' '}
            <GuideLink to="assigning" part="ownership">
              full section ownership
            </GuideLink>{' '}
            of variables: then the next apply deletes it.
          </p>
          <p>
            To delete it yourself, open the <Ui>Variables</Ui> tab of a profile. If the variable isn't typed there,
            click <Ui>New variable</Ui> and enter its name. Choose <Ui>Remove it from the repository</Ui>, save, and
            apply. That deletes it from every repository that uses the profile.
          </p>
        </>
      ),
    },
    {
      id: 'list-secrets',
      title: 'List the secrets a repository needs',
      body: (
        <>
          <p>
            On the <Ui>Secrets</Ui> tab of a profile, type the names of the secrets that its repositories need. An
            environment has a list of its own. From then on, each review says which ones are missing on GitHub.
          </p>
          <p>
            For a secret that only one repository needs, use <Ui>List the secrets it needs</Ui> in its panel.
          </p>
          <p>
            Taking a name off the list doesn't delete the secret. Repotted never deletes one, except along with an
            environment that you delete.
          </p>
        </>
      ),
    },
    {
      id: 'enter-values',
      title: 'Enter their values',
      body: (
        <>
          <p>
            Each listed secret has a line in the review: at the end for one repository, and under <Ui>Secrets</Ui> near
            the top for several. A missing one, marked <Ui>Missing</Ui>, has an open field. For one that's set, you see
            when, and <Ui>Change</Ui> replaces it. GitHub can't bring back a value you replaced. You can leave any field
            empty, and the rest still applies.
          </p>
          <p>
            The value stays in this tab until it's written. Your browser encrypts it for GitHub, and Repotted saves it
            nowhere. That's also why it's lost if you close the tab first.
          </p>
          <p>
            When you apply to several repositories, you enter each secret once, and select which repositories get it.{' '}
            <Ui>Separate values</Ui> gives each its own field.
          </p>
        </>
      ),
    },
    {
      id: 'filler',
      title: "When you don't have the value yet",
      body: (
        <>
          <p>
            You can leave the field empty. The secret stays missing, and later reviews ask again. That's the safer
            choice.
          </p>
          <p>
            If something needs the secret to exist, select <Ui>Use a filler value for now</Ui>. Repotted sets it to the
            text <code>REPOTTED_FILLER_REPLACE_ME</code>, marks it <Ui>Filler value</Ui>, and goes on asking for the
            real one. Workflows that check only whether the secret is empty will run with the filler. Filler never
            replaces a value that's there.
          </p>
        </>
      ),
    },
    {
      id: 'who-can-see',
      title: 'Who can see the names and values',
      body: (
        <p>
          Whoever can read your <GuideLink to="keeping-profiles">config repository</GuideLink> can read the values of
          variables and the names of secrets in it. If it's public, that's everyone. Repotted reminds you on the pages
          where it matters.
        </p>
      ),
    },
  ],
};

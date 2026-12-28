import type { GuidePage } from '../page.js';
import { CodeBlock, GuideLink, Note, Steps, Table } from '../parts.js';

export const agents: GuidePage = {
  slug: 'agents',
  title: 'Use Repotted with an AI agent',
  summary: 'Give an AI agent tools to capture repositories, plan changes from a profile, and apply a plan you approve.',
  sections: [
    {
      id: 'what-it-does',
      title: 'What an agent can do',
      body: (
        <>
          <p>
            Repotted has an MCP server, which gives an AI agent tools to work with. It runs on your computer. You can
            ask things like:
          </p>
          <ul>
            <li>"Which settings differ between octo-org/app and octo-org/web?"</li>
            <li>"Write a profile with the merge settings and rulesets of octo-org/app."</li>
            <li>"What would base.yaml change in octo-org/web?"</li>
          </ul>
          <p>
            To change a repository, the agent has to make a plan first. The plan lists each change, with the value now
            and the value after. The agent can apply only a plan that it got this way, and can't add anything to it.
          </p>
          <Note>
            <p>
              <strong>Read the plan before you agree.</strong> Repotted tells the agent to show it to you and to get
              your yes, but it can't check that the agent did. Have your client ask you each time before it uses the{' '}
              <code>apply</code> tool, or <a href="#read-only">leave that tool out</a>.
            </p>
          </Note>
        </>
      ),
    },
    {
      id: 'set-up',
      title: 'Set it up',
      body: (
        <>
          <p>
            You need <a href="https://nodejs.org/">Node.js</a> 22 or later. Add this to the MCP settings of your client:
          </p>
          <CodeBlock label="MCP client settings">{`
{
  "mcpServers": {
    "repotted": { "command": "npx", "args": ["-y", "repotted", "mcp"] }
  }
}
`}</CodeBlock>
          <p>
            Where these settings are, and their exact form, depends on the client. What it has to run is{' '}
            <code>npx -y repotted mcp</code>.
          </p>
          <p>
            Paths to profiles count from the folder that the server starts in, which the client chooses. If a file isn't
            found, give the agent its full path.
          </p>
        </>
      ),
    },
    {
      id: 'sign-in',
      title: 'Sign in',
      body: (
        <>
          <p>
            If you've signed in on the command line, the agent uses that sign-in, and there's nothing to do. Otherwise:
          </p>
          <Steps>
            <li>
              Ask the agent for something, such as to capture a repository. It gives you a code instead of an answer.
            </li>
            <li>
              Open <a href="https://github.com/login/device">github.com/login/device</a>, enter the code, and authorize
              the Repotted App.
            </li>
            <li>Tell the agent to try again.</li>
          </Steps>
          <p>
            The App also has to be on the repositories you want to manage. See{' '}
            <GuideLink to="access" part="choose-repositories">
              Choose the repositories it can reach
            </GuideLink>
            .
          </p>
          <p>
            The server finds its sign-in the way the command does, so a token in <code>GITHUB_TOKEN</code> works too.{' '}
            <GuideLink to="command-line" part="use-a-token">
              Use a token instead
            </GuideLink>{' '}
            has the order. To sign out, run <code>npx repotted logout</code>.
          </p>
        </>
      ),
    },
    {
      id: 'tools',
      title: 'The tools',
      body: (
        <>
          <Table headings={['Tool', 'What it does', 'Changes GitHub']}>
            <tr>
              <td>
                <code>capture</code>
              </td>
              <td>
                Reads a repository and returns its configuration as a profile. With a <code>kind</code> and a{' '}
                <code>name</code>, it returns one ruleset, environment, variable, or Actions policy as a{' '}
                <GuideLink to="shared-definitions">reusable definition</GuideLink>.
              </td>
              <td>No</td>
            </tr>
            <tr>
              <td>
                <code>plan</code>
              </td>
              <td>
                Compares a repository with a profile, given as text or as a file, and lists the changes. If there are
                any, it returns a <code>plan_id</code> for <code>apply</code>.
              </td>
              <td>No</td>
            </tr>
            <tr>
              <td>
                <code>apply</code>
              </td>
              <td>
                Applies one plan, by its <code>plan_id</code>.
              </td>
              <td>Yes</td>
            </tr>
            <tr>
              <td>
                <code>check_actions</code>
              </td>
              <td>Checks what patterns of allowed actions match on GitHub.</td>
              <td>No</td>
            </tr>
            <tr>
              <td>
                <code>find_actions</code>
              </td>
              <td>Searches GitHub for actions to allow.</td>
              <td>No</td>
            </tr>
          </Table>
          <p>
            <code>apply</code> checks the repository again before it writes. If it changed since the plan, nothing is
            written, and the agent has to plan again. Each plan works once, and only until the server stops.
          </p>
          <p>
            <code>plan</code> can also{' '}
            <GuideLink to="profile-file" part="ownership">
              delete what the profile doesn't list
            </GuideLink>
            , when the agent names sections as <code>authoritative</code>. The plan then starts with{' '}
            <code>Full ownership</code>, and lists each deletion.
          </p>
          <p>
            No tool takes a secret's value, because the conversation would keep it. For a profile that lists secrets,{' '}
            <code>plan</code> says which are missing, and how to set them with the GitHub CLI. Don't paste a value into
            the chat.
          </p>
          <p>
            The tools apply one profile to one repository at a time, and don't save files. To prepare one-off changes,
            apply to several repositories, or sync profiles, use{' '}
            <GuideLink to="command-line">the command line</GuideLink>.
          </p>
        </>
      ),
    },
    {
      id: 'read-only',
      title: 'Read-only mode',
      body: (
        <>
          <p>
            Add <code>"--read-only"</code> after <code>"mcp"</code>, and the server leaves out the <code>apply</code>{' '}
            tool:
          </p>
          <CodeBlock label="MCP client settings, read-only">{`
{
  "mcpServers": {
    "repotted": { "command": "npx", "args": ["-y", "repotted", "mcp", "--read-only"] }
  }
}
`}</CodeBlock>
          <p>
            The agent can still capture and plan. You can save the profile it writes, and{' '}
            <GuideLink to="command-line" part="plan-and-apply">
              plan and apply it yourself
            </GuideLink>
            .
          </p>
          <p>
            This limits only these tools. An agent that may run commands on your computer could also run{' '}
            <code>repotted apply</code> there, so keep that behind a question in your client too.
          </p>
        </>
      ),
    },
  ],
};

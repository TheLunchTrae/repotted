import { isDeepEqual, policyActorTypes } from '@repotted/core';
import type { JSX } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';

import { counted } from '../../app/counted.js';
import type { GitHubAppLookup } from '../../app/profile-editor/bypass-actors.js';
import {
  canBePutBack,
  canBeTakenOut,
  type EntryField,
  type EntryList,
  entryNouns,
  type EntryRow,
} from '../../app/profile-editor/entry-edits.js';
import {
  branchPolicies,
  deploymentBranches,
  type DeploymentBranches,
  type Entry,
  hexColor,
  isEntry,
  items,
  parseWholeNumberUpTo,
  uniqueTrimmedNonBlankLines,
  allRefsTarget,
  defaultBranchTarget,
  namedRefTargetsProblem,
  refNames,
  refPatterns,
  refPatternsProblem,
  type RefSide,
  ruleOf,
  rulesetTarget,
  statusChecks,
  workflowPaths,
  workflowTargeting,
  withWorkflowPaths,
  type WorkflowTargeting,
  withWorkflowTargeting,
  withBranchPolicies,
  withDeploymentBranches,
  withKey,
  withNamedRefTarget,
  withRefPatterns,
  withRule,
  withRuleParameter,
  withStatusChecks,
} from '../../app/profile-editor/entry-forms.js';
import { entryFieldNames, pullRequestFlags, ruleKinds } from '../../app/profile-editor/entry-names.js';
import type { ProfileEditor } from '../../app/profile-editor/profile-editor.js';
import { asVariableName } from '../../app/profile-editor/variables.js';
import { Check } from '../layout/check.js';
import { land } from '../layout/land.js';
import { run } from '../layout/run.js';
import { Tooltip } from '../layout/tooltip.js';
import { RulesetTypePill } from '../profiles/ruleset-type.js';
import type { SharedDefinitions } from '../profiles/shared-definitions.js';
import { VariableSummary } from '../profiles/variable-summary.js';
import { BypassList } from './bypass-list.js';
import { Group, TextBox, type TextProps, text } from './entry-fields.js';
import { EntryRowState, EntrySelectionBar, ReferenceChangeNote } from './entry-list.js';
import { MissingPermissionsNote } from './missing-permissions-note.js';
import { ExistsOnGitHub, useExistsOnGitHub, useWordsForOneApply } from './one-time-editing.js';
import { ReusableDefinitionOption } from './reusable-definition.js';
import { EnvironmentSecrets } from './secret-names.js';
import { EntryStateChoice, EnvironmentVariables, VariableNameNote, VariableValue } from './variables.js';
import { asSentence, WhatWasNotRead } from './what-was-not-read.js';

/** GitHub's own label colors, as its color picker offers them. */
const palette: readonly (readonly [string, string])[] = [
  ['b60205', 'Dark red'],
  ['d93f0b', 'Orange'],
  ['fbca04', 'Yellow'],
  ['0e8a16', 'Green'],
  ['006b75', 'Teal'],
  ['1d76db', 'Blue'],
  ['0052cc', 'Dark blue'],
  ['5319e7', 'Purple'],
  ['e99695', 'Pink'],
  ['f9d0c4', 'Peach'],
  ['fef2c0', 'Light yellow'],
  ['c2e0c6', 'Light green'],
  ['bfdadc', 'Light teal'],
  ['c5def5', 'Light blue'],
  ['bfd4f2', 'Pale blue'],
  ['d4c5f9', 'Lavender'],
];

/** How light a color is, from 0 to 1, by the weights the eye gives red, green, and blue. */
function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

interface FormProps {
  readonly entry: Entry;
  readonly saved: Entry | undefined;
  readonly change: (entry: Entry) => void;
  /** Why the field can't be saved, when the entry's problem is in it. */
  readonly problemIn: (field: EntryField) => string | undefined;
}

/** Asks the entries list to open an entry and put the keyboard in one of its fields. */
export interface EntryGoTo {
  readonly list: EntryList;
  readonly rowKey: string;
  readonly field: EntryField;
}

interface ChoiceProps<Value> {
  readonly label: string;
  readonly options: readonly (readonly [string, Value])[];
  /** The value chosen, or undefined when each repository keeps its own. */
  readonly value: Value | undefined;
  readonly onChoose: (value: Value | undefined) => void;
  readonly note?: string | undefined;
  readonly tooltip?: string | undefined;
}

function Choice<Value>({ label, options, value, onChoose, note, tooltip }: ChoiceProps<Value>): JSX.Element {
  const id = useId();
  const words = useWordsForOneApply();
  const existsOnGitHub = useExistsOnGitHub();
  return (
    <div class="setting">
      <div class="setting-head">
        <div class="setting-text">
          <span>
            <strong id={id}>{label}</strong>
            {tooltip !== undefined && <Tooltip about={label} text={tooltip} />}
          </span>
          {value === undefined && (
            <span class="muted small">
              {words('Not set here, so each repository keeps its own.', 'Not changed, so GitHub keeps what it has.')}
            </span>
          )}
        </div>
        <div
          class="segments"
          role="radiogroup"
          aria-labelledby={id}
          aria-describedby={note === undefined ? undefined : `${id}-note`}
        >
          {options.map(([name, option]) => (
            <label key={name}>
              <input
                type="radio"
                name={id}
                checked={value !== undefined && isDeepEqual(option, value)}
                onChange={() => {
                  onChoose(option);
                }}
              />
              <span>{name}</span>
            </label>
          ))}
        </div>
        <div class="setting-actions">
          {value !== undefined && !existsOnGitHub && (
            <button
              class="button button-quiet button-small"
              type="button"
              aria-label={`Leave ${label} to GitHub`}
              onClick={() => {
                onChoose(undefined);
              }}
            >
              Leave it to GitHub
            </button>
          )}
        </div>
      </div>
      {note !== undefined && (
        <p id={`${id}-note`} class="muted small">
          {note}
        </p>
      )}
    </div>
  );
}

function FieldProblem({ problem }: { readonly problem: string | undefined }): JSX.Element | null {
  return problem === undefined ? null : (
    <p class="problem small" role="alert">
      {problem}
    </p>
  );
}

interface LinesProps extends Omit<TextProps, 'value' | 'onText' | 'multiline'> {
  readonly lines: readonly string[];
  readonly onLines: (lines: string[]) => void;
}

function LinesBox({ lines, onLines, ...box }: LinesProps): JSX.Element {
  return (
    <TextBox
      {...box}
      multiline
      value={lines.join('\n')}
      onText={(typed) => {
        onLines(uniqueTrimmedNonBlankLines(typed));
        return undefined;
      }}
    />
  );
}

interface KeyChoiceProps
  extends Pick<FormProps, 'entry' | 'change'>, Pick<ChoiceProps<unknown>, 'label' | 'options' | 'note' | 'tooltip'> {
  readonly name: string;
}

/** A choice that sets one key of the entry, or leaves the key out so each repository keeps its own. */
function KeyChoice({ entry, change, name, label, options, note, tooltip }: KeyChoiceProps): JSX.Element {
  return (
    <Choice
      label={label}
      options={options}
      value={entry[name]}
      onChoose={(value) => {
        change(withKey(entry, name, value));
      }}
      note={note}
      tooltip={tooltip}
    />
  );
}

const enforcementOptions = [
  ['Active', 'active'],
  ['Evaluate', 'evaluate'],
  ['Disabled', 'disabled'],
] as const;

function enforcementOptionsWith(evaluate: boolean): ChoiceProps<unknown>['options'] {
  return enforcementOptions.filter(([, value]) => evaluate || value !== 'evaluate');
}

/** An entry that already has the value keeps the choice, to show it and go back to it. */
function offersValue(
  offered: boolean,
  { entry, saved }: Pick<FormProps, 'entry' | 'saved'>,
  name: string,
  value: string,
): boolean {
  return offered || entry[name] === value || saved?.[name] === value;
}

const onOrOff = [
  ['On', true],
  ['Off', false],
] as const;

interface RefTargetsProps extends Omit<FormProps, 'problemIn'> {
  readonly side: RefSide;
}

/**
 * The named targets are options, and the patterns are typed only once their
 * option is selected. An option the target doesn't offer still shows while
 * the entry names it, so it can be deselected.
 */
function RefTargets({ entry, saved, change, side }: RefTargetsProps): JSX.Element | null {
  const target = rulesetTarget(entry);
  const names = refNames(entry, side);
  const patterns = refPatterns(entry, side);
  const [patternsOpened, setPatternsOpened] = useState(patterns.length > 0);
  const id = useId();
  const tags = target === 'tag';
  const offered = target !== 'push';
  const options: (readonly [string, string, string | undefined])[] = [];
  if ((offered && !tags) || names.includes(defaultBranchTarget)) {
    options.push([defaultBranchTarget, 'Default branch', "Each repository's own default, such as main."]);
  }
  if ((offered && side === 'include') || names.includes(allRefsTarget)) {
    options.push([allRefsTarget, tags ? 'All tags' : 'All branches', undefined]);
  }
  const patternsSelected = (offered && patternsOpened) || patterns.length > 0;
  if (options.length === 0 && !offered && !patternsSelected) {
    return side === 'include' ? (
      <div class="setting">
        <span class="muted small">
          A push ruleset covers every push to the repository, so it has no branch or tag targets.
        </span>
      </div>
    ) : null;
  }
  const label = side === 'include' ? 'Include' : 'Exclude';
  const noun = tags ? 'tags' : 'branches';
  const targetsProblem = namedRefTargetsProblem(entry, side);
  return (
    <>
      <div class="setting" role="group" aria-labelledby={id} data-entry-field={`${side}-targets`} tabIndex={-1}>
        <div class="setting-text">
          <strong id={id}>{label}</strong>
          <span class="muted small">
            {side === 'include' ? `The ${noun} the ruleset covers.` : `The ${noun} it skips, even when included.`}
          </span>
        </div>
        <div class="check-list">
          {options.map(([name, optionLabel, note]) => (
            <Check
              key={name}
              label={optionLabel}
              note={note}
              checked={names.includes(name)}
              onCheck={(checked) => {
                change(withNamedRefTarget(entry, side, name, checked, saved));
              }}
            />
          ))}
          {(offered || patterns.length > 0) && (
            <Check
              label={tags ? 'Tags by pattern' : 'Branches by pattern'}
              checked={patternsSelected}
              onCheck={(checked) => {
                setPatternsOpened(checked);
                if (!checked) {
                  change(withRefPatterns(entry, side, [], saved));
                }
              }}
            />
          )}
        </div>
        <FieldProblem problem={targetsProblem} />
      </div>
      {patternsSelected && (
        <LinesBox
          nested
          field={`${side}-patterns`}
          label={tags ? 'Tag patterns' : 'Branch patterns'}
          mono
          lines={patterns}
          placeholder={tags ? 'refs/tags/v*' : 'refs/heads/release/*'}
          note={`One a line, such as ${tags ? 'refs/tags/v*' : 'refs/heads/release/*'}.`}
          problem={refPatternsProblem(entry, side)}
          onLines={(typed) => {
            setPatternsOpened(true);
            change(withRefPatterns(entry, side, typed, saved));
          }}
        />
      )}
    </>
  );
}

function ActionPolicyForm({
  entry,
  saved,
  change,
  problemIn,
  offersWhatOnlyOrganizationsHave,
}: FormProps & { readonly offersWhatOnlyOrganizationsHave: boolean }): JSX.Element {
  const words = useWordsForOneApply();
  const existsOnGitHub = useExistsOnGitHub();
  const offersEvaluate = offersValue(offersWhatOnlyOrganizationsHave, { entry, saved }, 'enforcement', 'evaluate');
  const include = workflowPaths(entry, 'include');
  const exclude = workflowPaths(entry, 'exclude');
  const targeting = workflowTargeting(entry);
  const events = ruleOf(entry, 'restrict_action_events');
  const eventParameters = isEntry(events?.['parameters']) ? events['parameters'] : {};
  const actors = ruleOf(entry, 'restrict_actions_actors');
  const actorParameters = isEntry(actors?.['parameters']) ? actors['parameters'] : {};
  const allowedActors = items(actorParameters['allowed_actors']).filter(isEntry);
  const setActors = (next: readonly Entry[]): void =>
    change(withRuleParameter(entry, 'restrict_actions_actors', 'allowed_actors', next));
  const toggleRule = (type: string, key: string, on: boolean): void => {
    const next = withRule(entry, type, on, saved);
    change(on && ruleOf(saved, type) === undefined ? withRuleParameter(next, type, key, []) : next);
  };
  const otherRules = items(entry['rules'])
    .filter(isEntry)
    .map((rule) => text(rule['type']))
    .filter((type) => type !== 'restrict_action_events' && type !== 'restrict_actions_actors');
  return (
    <>
      <Group
        title="Enforcement"
        {...(offersEvaluate
          ? {
              description:
                'Evaluate reports policy violations without blocking workflows and requires GitHub Enterprise.',
            }
          : {})}
      >
        <KeyChoice
          entry={entry}
          change={change}
          name="enforcement"
          label="Enforcement"
          options={enforcementOptionsWith(offersEvaluate)}
        />
      </Group>
      <Group
        title="Target workflows"
        description={
          existsOnGitHub
            ? 'The workflows the policy covers.'
            : 'New policies without workflow targets apply to all workflows. Updates preserve targets left unset.'
        }
      >
        <Choice<WorkflowTargeting>
          label="Workflow targeting"
          options={[
            ['All workflows', 'all'],
            ['Selected workflows', 'selected'],
          ]}
          value={targeting}
          onChoose={(value) => {
            change(withWorkflowTargeting(entry, value, saved));
          }}
        />
        {targeting === 'selected' &&
          (['include', 'exclude'] as const).map((side) => (
            <LinesBox
              key={side}
              label={side === 'include' ? 'Include workflow paths' : 'Exclude workflow paths'}
              field={`${side}-workflow-paths`}
              problem={problemIn(`${side}-workflow-paths`) ?? problemIn('workflow-paths')}
              mono
              lines={workflowPaths(entry, side)}
              note={
                side === 'include'
                  ? 'One path or glob per line, such as .github/workflows/release.yml. Empty includes all workflows except exclusions.'
                  : 'One path or glob per line. Excluded workflows are outside this policy.'
              }
              onLines={(paths) => {
                change(
                  withWorkflowPaths(entry, side === 'include' ? paths : include, side === 'exclude' ? paths : exclude),
                );
              }}
            />
          ))}
      </Group>
      <Group title="Rules" description="Control which events and actors can trigger matching workflows.">
        <div data-entry-field="policy-rules" role="region" aria-label="Workflow rules" tabIndex={-1}>
          <FieldProblem problem={problemIn('policy-rules')} />
          <Check
            label="Restrict events"
            checked={events !== undefined}
            note="Only listed events may trigger workflows. An empty list blocks every event."
            onCheck={(on) => toggleRule('restrict_action_events', 'allowed_events', on)}
          />
          {events !== undefined && (
            <LinesBox
              label="Allowed events"
              mono
              field="allowed-events"
              problem={problemIn('allowed-events')}
              lines={items(eventParameters['allowed_events']).map(String)}
              note="One event per line, such as push, pull_request, release, or workflow_dispatch."
              onLines={(allowed) =>
                change(withRuleParameter(entry, 'restrict_action_events', 'allowed_events', allowed))
              }
            />
          )}
          <Check
            label="Restrict actors"
            checked={actors !== undefined}
            note="Only listed actors may trigger workflows. An empty list blocks every actor."
            onCheck={(on) => toggleRule('restrict_actions_actors', 'allowed_actors', on)}
          />
          {actors !== undefined && (
            <>
              {allowedActors.map((actor, index) => (
                <fieldset class="settings-group" key={index} aria-label={`Actor ${index + 1}`}>
                  <legend>Actor {index + 1}</legend>
                  <label class="form-field">
                    <span>Actor type</span>
                    <select
                      class="field"
                      data-entry-field={`actor-${index}-type`}
                      aria-invalid={problemIn(`actor-${index}-type`) !== undefined}
                      value={text(actor['type'])}
                      onChange={(event) =>
                        setActors(
                          allowedActors.map((item, at) =>
                            at === index ? { ...item, type: event.currentTarget.value } : item,
                          ),
                        )
                      }
                    >
                      {policyActorTypes.map((type) => (
                        <option key={type} value={type}>
                          {type}
                        </option>
                      ))}
                    </select>
                  </label>
                  <FieldProblem problem={problemIn(`actor-${index}-type`)} />
                  <TextBox
                    label="Actor ID"
                    value={text(actor['id'])}
                    field={`actor-${index}-id`}
                    problem={problemIn(`actor-${index}-id`)}
                    note="The actor’s numeric GitHub ID."
                    onText={(typed) => {
                      const id = /^-?\d+$/u.test(typed) ? Number(typed) : typed;
                      setActors(allowedActors.map((item, at) => (at === index ? { ...item, id } : item)));
                      return undefined;
                    }}
                  />
                  <button
                    class="button button-quiet button-small"
                    type="button"
                    onClick={() => setActors(allowedActors.filter((_, at) => at !== index))}
                  >
                    Remove actor {index + 1}
                  </button>
                </fieldset>
              ))}
              <button
                class="button button-small"
                type="button"
                onClick={() => setActors([...allowedActors, { type: 'User', id: '' }])}
              >
                Add actor
              </button>
            </>
          )}
          {otherRules.length > 0 && (
            <p class="muted small">
              Additional rules are kept as configured: {otherRules.join(', ')}.{' '}
              {words('Edit them in the YAML file.', "They can't be changed here.")}
            </p>
          )}
        </div>
      </Group>
    </>
  );
}

function RulesetForm({
  entry,
  saved,
  change,
  problemIn,
  offersWhatOnlyOrganizationsHave,
  appLookup,
  disabled,
}: FormProps & {
  readonly offersWhatOnlyOrganizationsHave: boolean;
  readonly appLookup: GitHubAppLookup | undefined;
  readonly disabled: boolean;
}): JSX.Element {
  const words = useWordsForOneApply();
  const existsOnGitHub = useExistsOnGitHub();
  const known = new Set(ruleKinds.map(([type]) => type));
  const others = items(entry['rules'])
    .filter(isEntry)
    .map((rule) => text(rule['type']))
    .filter((type) => !known.has(type));
  const pullRequest = ruleOf(entry, 'pull_request');
  const pullParameters = isEntry(pullRequest?.['parameters']) ? pullRequest['parameters'] : {};
  const checks = ruleOf(entry, 'required_status_checks');
  const checkParameters = isEntry(checks?.['parameters']) ? checks['parameters'] : {};
  const offersPushes = offersValue(offersWhatOnlyOrganizationsHave, { entry, saved }, 'target', 'push');
  const offersEvaluate = offersValue(offersWhatOnlyOrganizationsHave, { entry, saved }, 'enforcement', 'evaluate');
  return (
    <>
      <Group title="Target">
        <KeyChoice
          entry={entry}
          change={change}
          name="target"
          label={entryFieldNames.target}
          options={[['Branches', 'branch'], ['Tags', 'tag'], ...(offersPushes ? [['Pushes', 'push'] as const] : [])]}
        />
        <KeyChoice
          entry={entry}
          change={change}
          name="enforcement"
          label="Enforcement"
          options={enforcementOptionsWith(offersEvaluate)}
          note={
            offersEvaluate
              ? 'Evaluate reports what the ruleset would block without blocking it, and requires GitHub Enterprise.'
              : undefined
          }
        />
        <RefTargets entry={entry} saved={saved} change={change} side="include" />
        <RefTargets entry={entry} saved={saved} change={change} side="exclude" />
      </Group>
      <BypassList
        entry={entry}
        saved={saved}
        change={change}
        problem={problemIn('bypass-list')}
        appLookup={appLookup}
        organizationActorsOffered={offersWhatOnlyOrganizationsHave}
        disabled={disabled}
      />
      <Group
        title="Rules"
        description={
          entry['rules'] === undefined
            ? words(
                'The profile sets no rules for it, so each repository keeps the rules its ruleset has.',
                'Its rules are not changed, so GitHub keeps those it has.',
              )
            : existsOnGitHub
              ? 'The rules it enforces.'
              : 'The ruleset has exactly these rules on each repository. Applying removes every other rule it has there.'
        }
      >
        {entry['rules'] !== undefined && !existsOnGitHub && (
          <div class="setting">
            <button
              class="button button-quiet button-small"
              type="button"
              onClick={() => {
                change(withKey(entry, 'rules', undefined));
              }}
            >
              Leave its rules to GitHub
            </button>
          </div>
        )}
        {ruleKinds.map(([type, label, description]) => (
          <div class="setting" key={type}>
            <Check
              label={label}
              note={description}
              checked={ruleOf(entry, type) !== undefined}
              onCheck={(checked) => {
                change(withRule(entry, type, checked, saved));
              }}
            />
            {type === 'pull_request' && pullRequest !== undefined && (
              <div class="setting-nested rule-options">
                <TextBox
                  label={entryFieldNames.required_approving_review_count}
                  tooltip="With 0, a change still needs a pull request, but nobody has to approve it."
                  value={text(pullParameters['required_approving_review_count'])}
                  placeholder={existsOnGitHub ? '0' : words("Each repository's own", 'Not changed')}
                  onText={(typed) => {
                    const approvals = parseWholeNumberUpTo(typed, 10, 'Required approvals');
                    if (typeof approvals === 'string') {
                      return approvals;
                    }
                    change(
                      withRuleParameter(
                        entry,
                        type,
                        'required_approving_review_count',
                        approvals.value ?? (existsOnGitHub ? 0 : undefined),
                      ),
                    );
                    return undefined;
                  }}
                />
                {pullRequestFlags.map(([key, flag]) => (
                  <Choice<unknown>
                    key={key}
                    label={flag}
                    options={onOrOff}
                    value={pullParameters[key]}
                    onChoose={(value) => {
                      change(withRuleParameter(entry, type, key, value));
                    }}
                  />
                ))}
              </div>
            )}
            {type === 'required_status_checks' && checks !== undefined && (
              <div class="setting-nested rule-options">
                <Choice<unknown>
                  label={entryFieldNames.strict_required_status_checks_policy}
                  options={onOrOff}
                  value={checkParameters['strict_required_status_checks_policy']}
                  onChoose={(value) => {
                    change(withRuleParameter(entry, type, 'strict_required_status_checks_policy', value));
                  }}
                />
                <LinesBox
                  label="Status checks"
                  field="status-checks"
                  problem={problemIn('status-checks')}
                  mono
                  lines={statusChecks(entry)}
                  note="One check a line, by the name it reports."
                  tooltip="For a GitHub Actions check, type the job's name, not the workflow's. A check that never reports keeps pull requests from merging."
                  onLines={(contexts) => change(withStatusChecks(entry, contexts, saved))}
                />
              </div>
            )}
          </div>
        ))}
        {others.length > 0 && (
          <p class="setting muted small">
            {words('Also keeps these rules from the profile file', 'Also has these rules, which have no field here')}:{' '}
            {others.join(', ')}.
          </p>
        )}
      </Group>
    </>
  );
}

const branchChoices: readonly (readonly [string, DeploymentBranches])[] = [
  ['Any branch', 'any'],
  ['Protected branches', 'protected'],
  ['Chosen branches and tags', 'chosen'],
];

function EnvironmentForm({
  entry,
  saved,
  change,
  problemIn,
  editor,
  row,
  shared,
}: FormProps & {
  readonly editor: ProfileEditor;
  readonly row: EntryRow;
  readonly shared: SharedDefinitions;
}): JSX.Element {
  const words = useWordsForOneApply();
  const existsOnGitHub = useExistsOnGitHub();
  const branches = deploymentBranches(entry);
  const savedReviewers = items(saved?.['reviewers']);
  const patterns = (type: 'branch' | 'tag'): JSX.Element => (
    <LinesBox
      label={type === 'branch' ? 'Branch patterns' : 'Tag patterns'}
      field={`${type}-patterns`}
      problem={problemIn(`${type}-patterns`)}
      mono
      lines={branchPolicies(entry, type)}
      note={type === 'branch' ? 'One pattern a line, such as main or release/*.' : 'One pattern a line, such as v*.'}
      onLines={(names) => change(withBranchPolicies(entry, type, names, saved))}
    />
  );
  return (
    <>
      <Group title="Protection rules">
        <TextBox
          label={entryFieldNames.wait_timer}
          value={text(entry['wait_timer'])}
          placeholder={existsOnGitHub ? '0' : words("Each repository's own", 'Not changed')}
          onText={(typed) => {
            const minutes = parseWholeNumberUpTo(typed, 43_200, 'The wait timer');
            if (typeof minutes === 'string') {
              return minutes;
            }
            change(withKey(entry, 'wait_timer', minutes.value ?? (existsOnGitHub ? 0 : undefined)));
            return undefined;
          }}
        />
        <KeyChoice
          entry={entry}
          change={change}
          name="reviewers"
          label={entryFieldNames.reviewers}
          options={[
            ['None', []],
            ...(savedReviewers.length > 0
              ? [
                  [
                    `${savedReviewers.length} ${savedReviewers.length === 1 ? 'reviewer' : 'reviewers'}, as ${words('in the profile file', 'before')}`,
                    savedReviewers,
                  ] as const,
                ]
              : []),
          ]}
          note={[
            words('Reviewers are added in the profile file, by ID.', "Reviewers can't be added here."),
            `Up to six people${editor.offersWhatOnlyOrganizationsHave.value ? ' or teams' : ''}, and one approval is enough.`,
          ].join(' ')}
        />
        <KeyChoice
          entry={entry}
          change={change}
          name="prevent_self_review"
          label={entryFieldNames.prevent_self_review}
          options={onOrOff}
        />
        <KeyChoice
          entry={entry}
          change={change}
          name="can_admins_bypass"
          label={entryFieldNames.can_admins_bypass}
          options={onOrOff}
          tooltip="On by default on GitHub. Administrators can then deploy without waiting for the timer or the reviewers."
        />
      </Group>
      <Group title="Deployment branches and tags">
        <Choice
          label={entryFieldNames.deployment_branch_policy}
          options={branchChoices}
          value={branches}
          onChoose={(value) => {
            change(withDeploymentBranches(entry, value, saved));
          }}
          note={
            branches === 'protected'
              ? 'GitHub goes by branch protection rules here, not rulesets. In a repository with no branch protection rules, every branch can deploy. To be sure, use Chosen branches and tags.'
              : undefined
          }
        />
        {branches === 'chosen' && patterns('branch')}
        {branches === 'chosen' && patterns('tag')}
      </Group>
      <EnvironmentVariables
        editor={editor}
        row={row}
        entry={entry}
        change={change}
        problemIn={problemIn}
        shared={shared}
      />
      <EnvironmentSecrets editor={editor} row={row} entry={entry} />
    </>
  );
}

function LabelForm({
  entry,
  change,
  problemIn,
  savedName,
}: FormProps & { readonly savedName: string | undefined }): JSX.Element {
  const words = useWordsForOneApply();
  const existsOnGitHub = useExistsOnGitHub();
  const id = useId();
  const color = hexColor(entry);
  const typedColor = typeof entry['color'] === 'string' ? entry['color'] : '';
  const description = entry['description'];
  const renamedFrom = items(entry['renamed_from']).map(String);
  const name = typeof entry['name'] === 'string' ? entry['name'].trim() : '';
  // A label is the same one in any case, so only another name is a rename.
  const renamed = savedName !== undefined && name !== '' && name.toLowerCase() !== savedName.toLowerCase();
  return (
    <>
      <Group title="Look">
        <div class="setting">
          <div class="setting-head">
            <div class="setting-text">
              <strong id={id}>Color</strong>
              <span class="muted small">
                {entry['color'] === undefined
                  ? words(
                      "Not set here, so each repository keeps the label's own.",
                      'Not changed, so the label keeps its own.',
                    )
                  : 'One of GitHub’s colors, or six hex digits.'}
              </span>
            </div>
            <span
              class="label-preview"
              style={
                color === undefined
                  ? undefined
                  : { background: `#${color}`, color: luminance(color) > 0.6 ? '#14281a' : '#ffffff' }
              }
            >
              {name === '' ? 'label' : name}
            </span>
          </div>
          <div class="swatches" role="radiogroup" aria-labelledby={id}>
            {palette.map(([hex, swatch]) => (
              <label key={hex} title={swatch}>
                <input
                  type="radio"
                  name={id}
                  aria-label={swatch}
                  checked={color === hex}
                  onChange={() => {
                    change(withKey(entry, 'color', hex));
                  }}
                />
                <span style={{ background: `#${hex}` }} />
              </label>
            ))}
          </div>
        </div>
        <TextBox
          label="Hex color"
          field="color"
          mono
          value={typedColor}
          placeholder={words("Each repository's own", 'Not changed')}
          problem={problemIn('color')}
          onText={(typed) => {
            change(withKey(entry, 'color', typed.trim() === '' ? undefined : typed.trim()));
            return undefined;
          }}
        />
        <TextBox
          label="Description"
          value={typeof description === 'string' ? description : ''}
          note={
            description === undefined
              ? words('Each repository keeps its own description.', 'Not changed, so the label keeps its own.')
              : words('An empty description clears each repository’s.', 'An empty description clears it.')
          }
          onText={(typed) => {
            change(withKey(entry, 'description', typed));
            return undefined;
          }}
        />
        {description !== undefined && !existsOnGitHub && (
          <div class="setting">
            <button
              class="button button-quiet button-small"
              type="button"
              onClick={() => {
                change(withKey(entry, 'description', undefined));
              }}
            >
              Leave each repository's own description
            </button>
          </div>
        )}
      </Group>
      {!existsOnGitHub && (
        <Group
          title="Renames"
          description="A repository that has one of these names and not the label has it renamed, so issues and pull requests keep the label."
        >
          <LinesBox
            label={entryFieldNames.renamed_from}
            field="renamed-from"
            problem={problemIn('renamed-from')}
            lines={renamedFrom}
            note="One old name a line."
            onLines={(names) => change(withKey(entry, 'renamed_from', names.length > 0 ? names : undefined))}
          />
          {renamed && !renamedFrom.some((old) => old.toLowerCase() === savedName.toLowerCase()) && (
            <div class="setting">
              <p class="muted small">
                Applying creates {name} and leaves {savedName} on each repository, unless Renamed from lists {savedName}
                .
              </p>
              <button
                class="button button-small"
                type="button"
                onClick={() => {
                  change(withKey(entry, 'renamed_from', [...renamedFrom, savedName]));
                }}
              >
                Rename it on GitHub too
              </button>
            </div>
          )}
        </Group>
      )}
    </>
  );
}

function contentsInWords(environment: Entry): readonly string[] {
  return (
    [
      ['variables', 'variable'],
      ['secrets', 'secret'],
    ] as const
  ).flatMap(([list, one]) => {
    const listed = items(environment[list]).length;
    return listed === 0 ? [] : [counted(listed, one)];
  });
}

function summaryOfDeleted({ list, saved }: EntryRow): string {
  const contents = list === 'environments' && saved !== undefined ? contentsInWords(saved) : [];
  return contents.length === 0
    ? 'Applying deletes it from GitHub.'
    : `Deleted with its ${new Intl.ListFormat('en').format(contents)}.`;
}

export function entrySummary(row: EntryRow, editor: ProfileEditor): string {
  const entry = row.entry;
  if (entry === undefined) {
    return editor.startsFromGitHub
      ? summaryOfDeleted(row)
      : editor.changesOneApply
        ? 'Taken out of this apply.'
        : 'Taken out of the profile.';
  }
  if (entry['absent'] === true) {
    return 'Removed from each repository.';
  }
  if (row.list === 'rulesets' || row.list === 'actions_policies') {
    const rules = items(entry['rules']).length;
    return [
      row.list === 'rulesets' ? '' : text(entry['target']),
      text(entry['enforcement']),
      entry['rules'] === undefined ? '' : `${rules} ${rules === 1 ? 'rule' : 'rules'}`,
    ]
      .filter((part) => part !== '')
      .join(', ');
  }
  if (row.list === 'labels') {
    return text(entry['description']);
  }
  if (row.list === 'variables') {
    return text(entry['value']);
  }
  const waits =
    typeof entry['wait_timer'] === 'number' && (entry['wait_timer'] > 0 || !editor.startsFromGitHub)
      ? [`Waits ${counted(entry['wait_timer'], 'minute')}`]
      : [];
  if (!editor.startsFromGitHub) {
    return waits.join('');
  }
  const contents = contentsInWords(entry);
  return contents.length === 0 && waits.length === 0 && editor.notReadIn(row.list, row.savedName).length === 0
    ? 'No variables or secrets'
    : [...waits, ...contents].join(', ');
}

interface EntryFormProps {
  readonly single?: boolean;
  readonly editor: ProfileEditor;
  readonly row: EntryRow;
  readonly entry: Entry;
  readonly onBack: () => void;
  /** Set when the form opened to go to a problem in it. */
  readonly goTo: EntryGoTo | undefined;
  readonly shared: SharedDefinitions;
}

function EntryForm({ editor, row, entry, onBack, goTo, single, shared }: EntryFormProps): JSX.Element {
  const words = useWordsForOneApply();
  const noun = entryNouns[row.list];
  const back = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLDivElement>(null);
  // The form takes the keyboard when it opens, since the row that opened it is gone, or the field it opened to go
  // to, which is marked; for an entry with no problem as a whole, that is the field that names it.
  useEffect(() => {
    if (goTo === undefined) {
      back.current?.focus();
      return;
    }
    const field =
      form.current?.querySelector<HTMLElement>(`[data-entry-field="${goTo.field}"]`) ??
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      form.current?.querySelector<HTMLElement>('[data-entry-field="name"]');
    if (field === null || field === undefined) {
      back.current?.focus();
    } else {
      land(field, field.closest<HTMLElement>('.setting, .settings-group') ?? field);
    }
  }, [goTo]);
  const problemIn = (field: EntryField): string | undefined =>
    row.applyProblemField === field ? row.applyProblem : undefined;
  const wholeEntryProblem = problemIn('entry');
  const change = (next: Entry): void => {
    run(editor.changeEntry(row, next));
  };
  const missingPermissions = editor.entryListMissingPermissions.value[row.list];
  const turnedOff = missingPermissions.length > 0;
  const absent = entry['absent'] === true;
  const renamable = row.source === 'here' || row.source === undefined;
  const existsOnGitHub = editor.startsFromGitHub && row.savedName !== undefined;
  const cannotBeRenamed = existsOnGitHub && row.list === 'environments';
  const name = typeof entry['name'] === 'string' ? entry['name'] : '';
  // GitHub knows an environment by its name in any case, and a ruleset by its name as written.
  // A name only this profile's draft has is on no repository yet, so changing it leaves nothing behind.
  const appliedName = typeof row.applied?.['name'] === 'string' ? row.applied['name'] : undefined;
  const renamed =
    appliedName !== undefined &&
    name.trim() !== '' &&
    (row.list === 'rulesets' || row.list === 'actions_policies'
      ? name.trim() !== appliedName
      : name.trim().toLowerCase() !== appliedName.toLowerCase());
  return (
    <div class="groups" ref={form}>
      <div class="entry-bar">
        {single !== true && (
          <button
            class="button button-quiet"
            type="button"
            ref={back}
            onClick={() => {
              run(editor.addTypedSecretNames());
              onBack();
            }}
          >
            Back to {noun.many}
          </button>
        )}
        <span class="muted small">
          {editor.startsFromGitHub ? (
            row.savedName === undefined ? (
              'New. Applying adds it on GitHub.'
            ) : editor.isEntryChanged(row) ? (
              'Changed. The rest stays as it is on GitHub.'
            ) : (
              'As it is on GitHub.'
            )
          ) : row.source === undefined ? (
            editor.changesOneApply ? (
              'Set in this apply.'
            ) : (
              'New, not saved yet.'
            )
          ) : row.inDraft === 'new' ? (
            'New in the draft. It applies once you save.'
          ) : row.inDraft === 'changed' ? (
            'Changed in the draft. It applies once you save.'
          ) : row.source === 'here' ? (
            single === true ? (
              'Set in this definition.'
            ) : (
              `Set in ${editor.placeInProse}.`
            )
          ) : (
            <>
              From <span class="mono">{row.source}</span>. Changing it here overrides it.
            </>
          )}
        </span>
        {(row.unsaved || (editor.startsFromGitHub && editor.isEntryChanged(row))) && row.savedName !== undefined && (
          <button
            class="button button-quiet button-small"
            type="button"
            onClick={() => {
              run(editor.resetEntry(row));
            }}
          >
            Reset
          </button>
        )}
        {renamable && single !== true && (
          <button
            class="button button-quiet button-small"
            type="button"
            onClick={() => {
              run(editor.takeOut(row));
              onBack();
            }}
          >
            {editor.startsFromGitHub
              ? `${row.savedName === undefined ? 'Remove' : 'Delete'} ${noun.one}`
              : `Take out of ${
                  editor.changesOneApply
                    ? 'this apply'
                    : editor.ownSettingsOf === undefined
                      ? 'profile'
                      : 'its own settings'
                }`}
          </button>
        )}
      </div>
      {wholeEntryProblem !== undefined && (
        <div
          class={`notice ${row.outOfDate ? 'notice-drift' : 'notice-problem'}`}
          role="alert"
          data-entry-field="entry"
          tabIndex={-1}
        >
          <p>{wholeEntryProblem}</p>
          {row.outOfDate && (
            <div class="notice-actions">
              <button
                class="button"
                type="button"
                onClick={() => {
                  run(editor.keepEntry(row));
                }}
              >
                Keep mine
              </button>
              <button
                class="button"
                type="button"
                onClick={() => {
                  run(editor.resetEntry(row));
                }}
              >
                Reset
              </button>
            </div>
          )}
        </div>
      )}
      {turnedOff && (
        <MissingPermissionsNote permissions={missingPermissions} settingsUrl={editor.installationSettingsUrl.value} />
      )}
      <WhatWasNotRead warnings={existsOnGitHub ? editor.notReadIn(row.list, row.savedName) : []} />
      <ExistsOnGitHub.Provider value={existsOnGitHub}>
        <fieldset class="entry-fields" disabled={turnedOff}>
          <Group title={noun.title}>
            <TextBox
              label="Name"
              field="name"
              value={name}
              disabled={!renamable || cannotBeRenamed}
              problem={problemIn('name')}
              mono={row.list === 'variables'}
              uppercase={row.list === 'variables'}
              note={
                cannotBeRenamed ? (
                  `GitHub can't rename ${noun.article} ${noun.one}. To use another name, add a new one and delete this one.`
                ) : renamed && existsOnGitHub ? (
                  `Renamed. On GitHub now: ${appliedName}. GitHub renames the ${noun.one} in place, so it stays the same ${noun.one}.`
                ) : !renamable ? (
                  `It comes from ${row.source}, so it keeps its name.`
                ) : renamed && row.list !== 'labels' ? (
                  `GitHub knows each ${noun.one} by its name, so ${words('applying this profile', 'this apply')} creates ${name.trim()} and leaves ${appliedName} ${words('on each repository', 'on GitHub')} as it is.`
                ) : row.list === 'variables' && name.trim() !== '' ? (
                  <VariableNameNote name={name} />
                ) : undefined
              }
              onText={(typed) => {
                change({ ...entry, name: row.list === 'variables' ? asVariableName(typed) : typed });
                return undefined;
              }}
            />
            {!absent && row.list === 'variables' && (
              <VariableValue
                editor={editor}
                row={row}
                variable={entry}
                change={change}
                field="value"
                problem={problemIn('value')}
              />
            )}
            {!editor.startsFromGitHub && (
              <EntryStateChoice
                subject={noun.one}
                removeLabel="Remove it from the repository"
                absent={absent}
                whenAbsent={words(
                  'Applying deletes it from each repository that follows the profile.',
                  'Applying deletes it from GitHub.',
                )}
                onAbsent={(removes) => {
                  run(editor.setAbsent(row, removes));
                }}
              />
            )}
          </Group>
          {!absent && row.list === 'actions_policies' && (
            <ActionPolicyForm
              entry={entry}
              saved={row.saved}
              change={change}
              problemIn={problemIn}
              offersWhatOnlyOrganizationsHave={editor.offersWhatOnlyOrganizationsHave.value}
            />
          )}
          {!absent && row.list === 'rulesets' && (
            <RulesetForm
              entry={entry}
              saved={row.saved}
              change={change}
              problemIn={problemIn}
              offersWhatOnlyOrganizationsHave={editor.offersWhatOnlyOrganizationsHave.value}
              appLookup={editor.appLookup}
              disabled={turnedOff}
            />
          )}
          {!absent && row.list === 'environments' && (
            <EnvironmentForm
              entry={entry}
              saved={row.saved}
              change={change}
              problemIn={problemIn}
              editor={editor}
              row={row}
              shared={shared}
            />
          )}
          {!absent && row.list === 'labels' && (
            <LabelForm entry={entry} saved={row.saved} change={change} problemIn={problemIn} savedName={appliedName} />
          )}
        </fieldset>
      </ExistsOnGitHub.Provider>
      {single !== true && row.source === undefined && !absent && row.list !== 'labels' && row.list !== 'secrets' && (
        <ReusableDefinitionOption editor={editor} section={row.list} entryKey={row.key} defaultName={name} />
      )}
    </div>
  );
}

interface EntriesProps {
  readonly single?: boolean;
  readonly editor: ProfileEditor;
  /** Secrets are only named, so `SecretNames` lists them without a form for each. */
  readonly list: Exclude<EntryList, 'secrets'>;
  readonly goTo?: EntryGoTo | undefined;
  /** The libraries an environment takes shared variables from. */
  readonly shared: SharedDefinitions;
}

export function Entries({ editor, list: kind, goTo, single, shared: sharedDefinitions }: EntriesProps): JSX.Element {
  const words = useWordsForOneApply();
  const [openKey, setOpenKey] = useState<string | undefined>(goTo?.rowKey);
  const rows = editor.entries.value[kind];
  const list = useRef<HTMLUListElement>(null);
  // Only the form a go-to opened puts the keyboard in its field; one opened from the list again starts at the top.
  const [goingTo, setGoingTo] = useState<EntryGoTo | undefined>(goTo);
  useEffect(() => {
    if (goTo !== undefined) {
      setOpenKey(goTo.rowKey);
      setGoingTo(goTo);
    }
    // One that is deleted has no form to open, so the keyboard goes to its row, where it can be put back.
    const deleted = rows.find((row) => row.key === goTo?.rowKey && row.entry === undefined);
    const shownRow = [...(list.current?.children ?? [])].find(
      (item) => item instanceof HTMLElement && item.dataset['entryRow'] === deleted?.key,
    );
    const putBack = shownRow?.querySelector<HTMLElement>('button:enabled');
    if (deleted !== undefined && shownRow instanceof HTMLElement && putBack instanceof HTMLElement) {
      land(putBack, shownRow);
    }
  }, [goTo]);
  const noun = entryNouns[kind];
  const missingPermissions = editor.entryListMissingPermissions.value[kind];
  const reasonNotRead = editor.reasonListNotRead(kind);
  const turnedOff = missingPermissions.length > 0 || reasonNotRead !== undefined;
  const existingInWords =
    reasonNotRead !== undefined
      ? `The repository's ${noun.many} can't be changed here. ${asSentence(reasonNotRead)}`
      : rows.length === 0
        ? `The repository has no ${noun.many} on GitHub.`
        : `Every ${noun.one} the repository has on GitHub${editor.notReadIn(kind).length === 0 ? '' : ', but those named above'}.`;
  const previewingReferences = editor.previewingReferences.value;
  const open = single === true ? rows[0] : openKey === undefined ? undefined : editor.entryOpenedAs(kind, openKey);
  const add = useRef<HTMLButtonElement>(null);
  const shown = open?.entry === undefined ? undefined : open;
  // Once the open entry is gone, as after a reset of a new one, the list shows.
  useEffect(() => {
    if (openKey !== undefined && shown === undefined) {
      setOpenKey(undefined);
    }
  }, [openKey, shown]);
  // The list takes the keyboard back whenever a form closes, since the button that closed it is gone.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && shown === undefined) {
      if (add.current?.disabled === false) {
        add.current.focus();
      } else {
        list.current?.querySelector<HTMLButtonElement>('button.row:not(:disabled)')?.focus();
      }
    }
    wasOpen.current = shown !== undefined;
  }, [shown]);

  if (shown?.entry !== undefined && !previewingReferences) {
    return (
      <>
        <ReferenceChangeNote editor={editor} />
        <EntryForm
          key={openKey}
          editor={editor}
          row={shown}
          entry={shown.entry}
          goTo={goingTo?.rowKey === shown.key ? goingTo : undefined}
          single={single === true}
          shared={sharedDefinitions}
          onBack={() => {
            setOpenKey(undefined);
            setGoingTo(undefined);
          }}
        />
      </>
    );
  }

  return (
    <div class="groups">
      <ReferenceChangeNote editor={editor} />
      {missingPermissions.length > 0 && (
        <MissingPermissionsNote permissions={missingPermissions} settingsUrl={editor.installationSettingsUrl.value} />
      )}
      <div class="entry-bar">
        <p class="muted small">
          {editor.startsFromGitHub
            ? existingInWords
            : rows.length === 0
              ? words(
                  `The profile manages no ${noun.many}, so each repository keeps its own.`,
                  `No ${noun.many} are changed, so GitHub keeps what it has.`,
                )
              : words(
                  `The profile manages only the ${noun.many} it names. Each repository keeps its others.`,
                  `Only these ${noun.many} are changed. GitHub keeps the others.`,
                )}
        </p>
        <button
          class="button"
          type="button"
          ref={add}
          disabled={turnedOff || previewingReferences}
          onClick={() => {
            run(editor.addEntry(kind, { name: '' }).then(setOpenKey));
          }}
        >
          New {noun.one}
        </button>
      </div>
      {!previewingReferences && <EntrySelectionBar editor={editor} list={kind} />}
      {rows.length > 0 && (
        <ul class="rows" ref={list}>
          {rows.map((row) => {
            const entry = row.entry;
            const name = row.nameNowOrBefore;
            const color = entry === undefined ? undefined : hexColor(entry);
            return (
              <li key={row.key} class="selectable-row entry-row" data-entry-row={row.key}>
                <input
                  class="select-box"
                  type="checkbox"
                  aria-label={`Select ${name === '' ? `new ${noun.one}` : name}`}
                  checked={editor.isEntrySelected(row)}
                  disabled={previewingReferences}
                  onChange={(event) => {
                    editor.selectEntry(row, event.currentTarget.checked);
                  }}
                />
                <button
                  class="row"
                  type="button"
                  disabled={entry === undefined || previewingReferences}
                  onClick={() => {
                    setOpenKey(row.key);
                  }}
                >
                  {kind === 'labels' && color !== undefined ? (
                    <span
                      class="label-preview"
                      style={{ background: `#${color}`, color: luminance(color) > 0.6 ? '#14281a' : '#ffffff' }}
                    >
                      {name}
                    </span>
                  ) : kind === 'variables' ? (
                    <VariableSummary
                      name={name === '' ? `New ${noun.one}` : name}
                      value={entrySummary(row, editor)}
                      struck={entry === undefined}
                    />
                  ) : (
                    <span class={entry === undefined ? 'row-name struck' : 'row-name'}>
                      {name === '' ? `New ${noun.one}` : name}
                    </span>
                  )}
                  {kind === 'rulesets' && entry !== undefined && entry['absent'] !== true && (
                    <RulesetTypePill target={rulesetTarget(entry)} />
                  )}
                  {kind !== 'variables' && <span class="muted small entry-summary">{entrySummary(row, editor)}</span>}
                  <EntryRowState editor={editor} row={row} />
                </button>
                {canBePutBack(row) ? (
                  <button
                    key="change"
                    class="button button-quiet button-small"
                    type="button"
                    aria-label={`Put it back: ${name}`}
                    disabled={previewingReferences}
                    onClick={() => {
                      run(editor.putBack(row));
                    }}
                  >
                    Put it back
                  </button>
                ) : (
                  editor.startsFromGitHub &&
                  canBeTakenOut(row) && (
                    <button
                      key="change"
                      class="button button-quiet button-small"
                      type="button"
                      aria-label={`${row.savedName === undefined ? 'Remove' : 'Delete'} ${name === '' ? `new ${noun.one}` : name}`}
                      disabled={turnedOff}
                      onClick={() => {
                        if (row.savedName === undefined) {
                          add.current?.focus();
                        }
                        run(editor.takeOut(row));
                      }}
                    >
                      {row.savedName === undefined ? 'Remove' : 'Delete'}
                    </button>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

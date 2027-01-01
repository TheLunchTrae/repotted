export {
  checkActionPatterns,
  describeActionCheck,
  describeFoundAction,
  findActions,
} from './profiles/action-patterns.js';
export { createGitHub, errorInCauseChain, GitHubError, parseRepo, repoPath, sameName } from './github/client.js';
export type { GitHub } from './github/client.js';
export { findGitHubApp, gitHubAppSlug } from './github/apps.js';
export type { FoundGitHubApp } from './github/apps.js';
export { withReadLimit } from './github/reads.js';
export { applyPlan, ApplyError, resumeApply, StalePlanError } from './plan/apply.js';
export { captureEverything, captureProfile } from './plan/capture.js';
export type { ExistingSecret, ExistingSettings } from './plan/capture.js';
export type { Warning } from './plan/change.js';
export { changesWholeEntry, sections as sectionsInShownOrder } from './plan/change.js';
export { createPlan, OwnerMismatchError, skippedDrafts } from './plan/plan.js';
export { describeFailure, describeSkipped, describeWarning, failureReason, formatPlan } from './plan/format.js';
export { parsePlan } from './plan/saved-plan.js';
export type { Plan } from './plan/plan.js';
export {
  changeOwnerType,
  declaredReferences,
  withRewrittenReferences,
  editOwnSettings,
  environmentMovedBetweenFolders,
  environmentsAsWritten,
  editProfile,
  entryValueProblems,
  listProfiles,
  parseProfile,
  previewOwnSettings,
  previewProfile,
  previewProfileChanges,
  resolveOwnSettings,
  resolveProfilesTogether,
  assertOwnSettings,
  resolveProfile,
  settingPath,
  settingsSections,
  settingValueProblems,
  stringifyProfile,
  unknownKeyWarning,
} from './profiles/profile.js';
export { ProfileError, problemsOnLines } from './profiles/profile-error.js';
export { profileSizeProblem } from './profiles/profile-size.js';
export { parseYaml, visibleYaml } from './profiles/yaml-text.js';
export { layerSettings, sectionOfSettingKey } from './profiles/layered-settings.js';
export type { LayeredSettings, OverriddenSetting, SettingsByKey } from './profiles/layered-settings.js';
export { branchPatternProblem } from './profiles/ref-names.js';
export { isDeepEqual } from './shared/equal.js';
export { isNetworkPath } from './shared/file-paths.js';
export { hiddenCharacterIn, visibleLines, visibleText } from './shared/visible-text.js';
export { readProfileForEditing } from './profiles/editing.js';
export { rulesetsWithBypassActorIdsSettledBySave } from './profiles/bypass-actors.js';
export { variableReferencesOf, withRewrittenVariableReferences } from './profiles/environment-variables.js';
export { holdsSecretInName, looksLikeSecret } from './profiles/variable-values.js';
export { tidiedProfileText } from './profiles/profile-fields.js';
export type { ConfigurationProblem, EditableProfile } from './profiles/editing.js';
export { ownerHas, ownerTypes, partOwnerTypeCannotHold, settingRules } from './profiles/owner.js';
export type { OwnerNeed, OwnerType } from './profiles/owner.js';
export type { EntryEdit, OwnSettings, ProfileEdit } from './profiles/profile.js';
export { lockChanges, permissionsInProse } from './github/permissions.js';
export type { AppAccess } from './github/permissions.js';
export { permissionsMissingForProfilePart } from './plan/part-permissions.js';
export { readRepositoryVariables } from './plan/sections/variables.js';
export {
  readSecrets,
  readSecretsPublicKey,
  secretLockReason,
  SecretWriteError,
  writeSealedSecret,
} from './plan/sections/secrets.js';
export type { NamedSecret, SecretPlace } from './plan/sections/secrets.js';
export {
  definitionKind,
  definitionSectionOf,
  environmentKey,
  listSectionEntries,
  listSections,
  policyActorTypes,
  profileFileJsonSchema,
  namesReferencedFile,
  profileReferences,
  variableOrSecretKey,
} from './profiles/schema.js';
export type { DefinitionKind, ProfileReferences, RulesetTarget, Variable } from './profiles/schema.js';
export { currentUser, listRepositories, readAccess, readInstallationSettingsUrl } from './github/repositories.js';
export type { InstallationMissingPermissions, RefusedInstallation } from './github/repositories.js';
export { listBranches, profilesDifferBetweenCommits, readBranchChanges } from './profiles/branch-changes.js';
export type { BranchChanges } from './profiles/branch-changes.js';
export { ownSettingsPath, repositoryOfOwnSettingsPath } from './profiles/own-settings-path.js';
export { configCommitMessage, profileDisplayName } from './profiles/commit-messages.js';
export type { ConfigChange } from './profiles/commit-messages.js';
export {
  commitProfileChanges,
  keepOnNextSync,
  profilesChangedSinceSync,
  readBlob,
  repositoryFolder,
  syncFolder,
} from './profiles/sync.js';
export type { CompanionFile, SyncOptions, UnsyncedProfile } from './profiles/sync.js';
export {
  createStagedApply,
  discardStagedApply,
  editStagedApply,
  planStagedApply,
  previewStagedApply,
  resolveStagedApply,
  saveStagedEdits,
} from './staging/staged.js';
export type { StagedApply, StagedEdit, StagedPlan } from './staging/staged.js';
export { oneTimeEdits, previousNameKey } from './staging/one-time-edits.js';
export type { OneTimeEdits } from './staging/one-time-edits.js';
export {
  addToBatch,
  applyBatch,
  batchMemberFile,
  chosenMembers,
  copyEditsEverywhere,
  createBatch,
  discardBatch,
  discardBatchMember,
  editEverywhere,
  isBatch,
  isBatchPlan,
  isUnfinished,
  leaveOut,
  parseBatchPlan,
  planBatch,
  readBatch,
} from './staging/batch.js';
export type { Batch, BatchPlan, MemberResult } from './staging/batch.js';

export { settingCondition } from './profiles/setting-dependencies.js';
export type { SettingCondition } from './profiles/setting-dependencies.js';

export { captureDefinition } from './profiles/definitions.js';

export { fromBase64, hexDigest, toBase64 } from './shared/bytes.js';
export { getIn, isRecord } from './shared/records.js';

export { authoritativeSchema, type AuthoritativeSection } from './plan/ownership.js';
export { exportProfile, oneTimeSettings, readProfileImport, withBundledInside } from './profiles/profile-export.js';
export type { BundledChoice, BundledDefinition, OneTimeSettings, ProfileImport } from './profiles/profile-export.js';

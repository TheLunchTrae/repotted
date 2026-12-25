import type { Change } from './change.js';

function configuresSetupThatNeedsActions({ section, fields }: Change): boolean {
  return (
    section === 'security' &&
    fields.some(({ field }) => /^code_(?:scanning_default|quality)_setup\./u.test(field)) &&
    !fields.some(({ field, to }) => field.endsWith('_setup.state') && to === 'not-configured')
  );
}

/** Actions must be on before code scanning or code quality setup is configured, though its section comes later. */
export function orderSettingChanges(changes: readonly Change[]): readonly Change[] {
  const firstSetup = changes.findIndex(configuresSetupThatNeedsActions);
  const actionsOn = changes.findIndex(
    ({ section, fields }) =>
      section === 'actions' && fields.some(({ field, to }) => field === 'enabled' && to === true),
  );
  const turnsActionsOn = changes[actionsOn];
  if (firstSetup === -1 || turnsActionsOn === undefined || actionsOn < firstSetup) {
    return changes;
  }
  return [
    ...changes.slice(0, firstSetup),
    turnsActionsOn,
    ...changes.slice(firstSetup, actionsOn),
    ...changes.slice(actionsOn + 1),
  ];
}

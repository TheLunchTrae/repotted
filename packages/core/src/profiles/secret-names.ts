import { isRecord } from '../shared/records.js';
import { holdsSecrets, profileFields } from './profile-fields.js';
import { profileFile } from './schema.js';
import { yamlDocumentIfValid } from './yaml-text.js';

function environmentWithSecretsOnly(entry: unknown): readonly unknown[] {
  if (!isRecord(entry) || entry['secrets'] === undefined) {
    return [];
  }
  const mark = entry['draft'] === true ? { draft: true } : entry['absent'] === true ? { absent: true } : {};
  return [{ name: 'environment', secrets: entry['secrets'], ...mark }];
}

/** The file with nothing but its secrets, so what is wrong anywhere else in it can't hide a problem with them. */
function secretsOnly({ secrets, environments, drafts }: Readonly<Record<string, unknown>>): unknown {
  return {
    ...(secrets === undefined ? {} : { secrets }),
    ...(holdsSecrets(environments)
      ? { environments: Array.isArray(environments) ? environments.flatMap(environmentWithSecretsOnly) : environments }
      : {}),
    ...(isRecord(drafts)
      ? {
          drafts: Object.fromEntries(
            Object.entries(drafts).filter(([key]) => ['secrets', 'environments'].includes(key)),
          ),
        }
      : {}),
  };
}

/** Why the file's secrets aren't only names, without what is written there. Undefined when they are, or it isn't valid YAML. */
export function secretNamesProblem(text: string): string | undefined {
  const value: unknown = yamlDocumentIfValid(text)?.toJS();
  return isRecord(value)
    ? profileFile.safeParse(profileFields(secretsOnly(value)).known).error?.issues[0]?.message
    : undefined;
}

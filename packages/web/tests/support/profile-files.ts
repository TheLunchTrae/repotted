import type { ProfileFolderNode, ProfileListing, Profiles } from '../../src/app/profiles/profiles.js';
import { mkdir, writeFile } from '../../src/engine/files.js';
import { dirname } from '../../src/engine/path.js';

export async function writeFiles(texts: Readonly<Record<string, string>>, folder = '/profiles/browser'): Promise<void> {
  for (const [name, text] of Object.entries(texts)) {
    await mkdir(dirname(`${folder}/${name}`), { recursive: true });
    await writeFile(`${folder}/${name}`, text);
  }
}

export function drawn(node: ProfileFolderNode, indent = ''): string[] {
  return [
    ...node.profiles.map((profile) => `${indent}${profile.name}`),
    ...node.folders.flatMap((folder) => [
      `${indent}${folder.name}/ ${folder.count}${folder.open ? '' : ' closed'}`,
      ...(folder.open ? drawn(folder, `${indent}  `) : []),
    ]),
  ];
}

export function listed(profiles: Profiles, name: string): ProfileListing {
  const listing = profiles.listings.value.find((item) => item.name === name);
  if (listing === undefined) {
    throw new Error(`The list should have ${name}.`);
  }
  return listing;
}

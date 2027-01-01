export interface LoadingText {
  readonly spokenStatus: string;
  readonly lines: readonly string[];
}

export const loadingTexts = {
  signIn: {
    spokenStatus: 'Checking your sign-in…',
    lines: [
      'Checking your sign-in at the garden gate…',
      'Looking for your sign-in under the flowerpot…',
      "Seeing if you're still signed in…",
    ],
  },
  repositories: {
    spokenStatus: 'Reading your repositories…',
    lines: [
      'Rounding up your repositories…',
      'Lining up your repositories on the shelf…',
      'Dusting off your repositories…',
      'Carrying your repositories in from GitHub…',
      'Counting your repositories, pot by pot…',
    ],
  },
  repositoriesRefresh: {
    spokenStatus: 'Refreshing your repositories…',
    lines: [
      'Checking your repositories for new growth…',
      'Taking another walk past your repositories…',
      'Giving your repositories a fresh look…',
      'Seeing what sprouted in your repositories…',
    ],
  },
  ownSettings: {
    spokenStatus: 'Reading its own settings…',
    lines: [
      "Reading this repository's care label…",
      'Looking up how this one likes its settings…',
      "Checking this repository's care instructions…",
      "Digging up this repository's own settings…",
    ],
  },
  existingSettings: {
    spokenStatus: 'Reading what the repository has…',
    lines: [
      'Taking stock of everything in the pot…',
      'Digging up what the repository has…',
      'Counting leaves, roots, and rulesets…',
      'Looking over the whole plant…',
    ],
  },
  applyReview: {
    spokenStatus: 'Reviewing changes…',
    lines: [
      'Digging up the differences…',
      'Checking what needs repotting…',
      'Checking the leaves for differences…',
      'Working out what to replant…',
      'Comparing the old pot with the new one…',
    ],
  },
  batchReview: {
    spokenStatus: 'Reading from GitHub…',
    lines: [
      'Digging up the differences, pot by pot…',
      'Checking which pots need repotting…',
      'Comparing a whole shelf of repositories…',
      'Inspecting the greenhouse, row by row…',
      'Checking every pot for differences…',
    ],
  },
  comparison: {
    spokenStatus: 'Reading from GitHub…',
    lines: [
      'Comparing them leaf by leaf…',
      'Holding the repository up to the profile…',
      'Playing spot the difference…',
      'Digging up the differences…',
    ],
  },
  profiles: {
    spokenStatus: 'Reading your profiles…',
    lines: [
      'Leafing through your profiles…',
      'Fetching your profiles from the shed…',
      'Laying out your profiles on the bench…',
      'Sorting your profiles like seed packets…',
    ],
  },
  profilesUpdate: {
    spokenStatus: 'Updating profiles…',
    lines: ['Tending to your profiles…', 'Updating your profiles, leaf by leaf…', 'Keeping your profiles in bloom…'],
  },
  profile: {
    spokenStatus: 'Reading the profile…',
    lines: [
      'Leafing through the profile…',
      'Unpacking the profile…',
      "Reading the profile's care label…",
      'Unrolling the profile on the bench…',
    ],
  },
  definition: {
    spokenStatus: 'Loading definitions…',
    lines: [
      'Looking for this definition on the shelf…',
      'Digging out this definition…',
      'Fetching this definition from the shed…',
    ],
  },
  importedFile: {
    spokenStatus: 'Reading the file…',
    lines: [
      'Unwrapping the file…',
      'Unpacking the file…',
      'Shaking the soil off the file…',
      "Reading the file's care label…",
    ],
  },
  branches: {
    spokenStatus: 'Reading the branches…',
    lines: [
      'Counting the branches…',
      'Climbing up to see the branches…',
      'Seeing which branches have grown…',
      'Shaking the tree for branches…',
    ],
  },
  branchPreview: {
    spokenStatus: 'Reading the branch from GitHub…',
    lines: [
      'Climbing out onto the branch…',
      'Seeing what grew on this branch…',
      'Inspecting the branch, leaf by leaf…',
      'Looking for new leaves on the branch…',
    ],
  },
} satisfies Readonly<Record<string, LoadingText>>;

export function definitionsLoadingText(nouns: string): LoadingText {
  return {
    spokenStatus: `Reading your ${nouns}…`,
    lines: [
      `Leafing through your ${nouns}…`,
      `Fetching your ${nouns} from the shed…`,
      `Laying out your ${nouns} on the bench…`,
      `Dusting off your ${nouns}…`,
    ],
  };
}

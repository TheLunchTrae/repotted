import { createContext } from 'preact';
import { useContext } from 'preact/hooks';

/** Whether the editor around it holds one apply's changes, so its forms speak of those and not of what a profile manages. */
export const ChangesOneApply = createContext(false);

/** Whether the entry whose form this is was read from GitHub, where the repository has it under every field it shows. */
export const ExistsOnGitHub = createContext(false);

export function useExistsOnGitHub(): boolean {
  return useContext(ExistsOnGitHub);
}

export function useWordsForOneApply(): (inProfile: string, inOneApply: string) => string {
  const changesOneApply = useContext(ChangesOneApply);
  return (inProfile, inOneApply) => (changesOneApply ? inOneApply : inProfile);
}

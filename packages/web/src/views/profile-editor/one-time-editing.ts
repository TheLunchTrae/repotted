import { createContext } from 'preact';
import { useContext } from 'preact/hooks';

/** Whether the editor around it holds one apply's changes, so its forms speak of those and not of what a profile manages. */
export const ChangesOneApply = createContext(false);

export function useWordsForOneApply(): (inProfile: string, inOneApply: string) => string {
  const changesOneApply = useContext(ChangesOneApply);
  return (inProfile, inOneApply) => (changesOneApply ? inOneApply : inProfile);
}

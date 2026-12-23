import { useEffect, useRef } from 'preact/hooks';

import { pathAfter, type Profiles } from '../../app/profiles/profiles.js';

/** Calls `follow` when files move or go while this is drawn, with where the file at a path is now, or undefined. */
export function useRelocations(
  profiles: Profiles,
  follow: (pathNow: (path: string) => string | undefined) => void,
): void {
  const relocations = profiles.relocations.value;
  const followed = useRef(relocations.length);
  useEffect(() => {
    const unseen = relocations.slice(followed.current);
    followed.current = relocations.length;
    if (unseen.length > 0) {
      follow((path) => pathAfter(path, unseen));
    }
  }, [relocations]);
}

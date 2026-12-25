import { afterEach } from 'vitest';

import { rm } from '../../src/engine/files.js';

afterEach(() => rm('/', { recursive: true }));

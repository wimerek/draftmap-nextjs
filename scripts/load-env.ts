/**
 * Load .env.local the way `next build` does. Import this FIRST in a prebuild script, so
 * flags read at module load (lib/draftYears.ts) agree between the scripts and the build.
 */
import { loadEnvConfig } from '@next/env';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

loadEnvConfig(join(dirname(fileURLToPath(import.meta.url)), '..'));

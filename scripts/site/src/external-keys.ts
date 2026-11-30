/**
 * Prints the bucket key patterns a production deploy must leave alone, one per line: the paths
 * of the external games in site.json (play/<slug>/*). Read by .github/scripts/sync-site.sh.
 *
 * Usage: node scripts/site/src/external-keys.ts
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { externalKeyPatterns, parseSiteConfig } from './site-config.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const config = parseSiteConfig(JSON.parse(readFileSync(join(repoRoot, 'site.json'), 'utf8')));
for (const pattern of externalKeyPatterns(config)) console.log(pattern);

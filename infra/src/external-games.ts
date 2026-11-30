/**
 * Games built and uploaded by other repositories (ADR-0014). Each gets its own deploy role that
 * can write only under play/<slug>/ of the site bucket. The site's own production deploy leaves
 * that path alone (site.json "external": true, .github/scripts/sync-site.sh).
 *
 * The values are not secret: they are the public names and numeric IDs that GitHub puts in the
 * OIDC `sub` claim. They live here, not in config/deploy.json, so that a change to who may
 * deploy shows up in a reviewed diff.
 */

export interface ExternalGameDeployer {
  /** Construct ID part, e.g. "PocketCrown" -> DeployPocketCrownRole. */
  readonly id: string;
  /** The game's slug in site.json; the role writes only play/<slug>/. */
  readonly slug: string;
  readonly github: {
    readonly owner: string;
    readonly ownerId: string;
    readonly repo: string;
    readonly repoId: string;
    /**
     * GitHub Environment of the deploy job. Its deployment branches must be limited to main in
     * that repository (a pull request could otherwise ask for it and get the same `sub`).
     */
    readonly environment: string;
  };
}

export const EXTERNAL_GAME_DEPLOYERS: readonly ExternalGameDeployer[] = [
  {
    id: 'PocketCrown',
    slug: 'pocket-crown',
    github: {
      owner: 'kojiisd',
      ownerId: '1331301',
      repo: 'pocketcrown',
      repoId: '1471809167',
      environment: 'production',
    },
  },
];

/** The OIDC `sub` of the deploy job, in GitHub's immutable form (as in config.ts). */
export function externalDeployerSubject(deployer: ExternalGameDeployer): string {
  const { owner, ownerId, repo, repoId, environment } = deployer.github;
  return `repo:${owner}@${ownerId}/${repo}@${repoId}:environment:${environment}`;
}

/** Bucket key prefix the deployer may write: play/<slug>/. */
export function externalKeyPrefix(deployer: ExternalGameDeployer): string {
  return `play/${deployer.slug}/`;
}

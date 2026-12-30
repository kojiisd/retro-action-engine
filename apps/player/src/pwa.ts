/**
 * The page's side of the offline copy (ADR-0010, revision M4-4): registers the build's service
 * worker and tells when a new version has been fetched and waits. The page offers it on the title
 * screen and in the settings (never in the middle of a game, where a reload would lose what was
 * not saved); taking it reloads the page.
 */

/** What boot needs: whether a new version waits, and a way to take it. */
export interface UpdateSource {
  /** Called once a new version waits (at once if one already does). */
  onReady(listener: () => void): void;
  /** Makes the waiting version take over, then reloads the page. */
  apply(): void;
}

/** The parts of the browser's service worker objects used here (fakes in the tests). */
export interface WorkerLike {
  readonly state: string;
  postMessage(message: unknown): void;
  addEventListener(type: 'statechange', listener: () => void): void;
}
export interface RegistrationLike {
  readonly installing: WorkerLike | null;
  readonly waiting: WorkerLike | null;
  update(): Promise<unknown>;
  addEventListener(type: 'updatefound', listener: () => void): void;
}
export interface ContainerLike {
  readonly controller: unknown;
  addEventListener(
    type: 'controllerchange',
    listener: () => void,
    options?: { once: boolean },
  ): void;
}

/**
 * Follows a registration: a worker that finishes installing while the page already has a
 * controller is a new version (the first install takes over at once, by itself, and is not
 * offered).
 */
export function watchUpdates(
  container: ContainerLike,
  registration: RegistrationLike,
  reload: () => void,
): UpdateSource {
  let waiting: WorkerLike | null = null;
  const listeners: Array<() => void> = [];
  const found = (worker: WorkerLike) => {
    if (container.controller === null || container.controller === undefined) return;
    waiting = worker;
    for (const listener of listeners.splice(0)) listener();
  };
  const follow = (worker: WorkerLike) => {
    if (worker.state === 'installed') found(worker);
    else
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed') found(worker);
      });
  };
  if (registration.waiting !== null) found(registration.waiting);
  else if (registration.installing !== null) follow(registration.installing);
  registration.addEventListener('updatefound', () => {
    if (registration.installing !== null) follow(registration.installing);
  });
  return {
    onReady(listener) {
      if (waiting !== null) listener();
      else listeners.push(listener);
    },
    apply() {
      const worker = waiting;
      if (worker === null) return;
      container.addEventListener('controllerchange', reload, { once: true });
      worker.postMessage({ type: 'SKIP_WAITING' });
    },
  };
}

/**
 * Registers `url` (the build's `sw.js`; its scope is its directory) and checks for a new version
 * again whenever the page comes back into view. Undefined where service workers are not offered.
 */
export async function registerServiceWorker(
  url: string,
  page: { readonly navigator: Navigator; readonly document: Document; readonly location: Location },
): Promise<UpdateSource | undefined> {
  const container = page.navigator.serviceWorker;
  if (container === undefined) return undefined;
  const registration = await container.register(url);
  page.document.addEventListener('visibilitychange', () => {
    if (page.document.visibilityState === 'visible')
      void registration
        .update()
        .catch((error: unknown) => console.warn(`[pwa] update check failed: ${String(error)}`));
  });
  return watchUpdates(container, registration, () => page.location.reload());
}

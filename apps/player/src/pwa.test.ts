import { describe, expect, it } from 'vitest';
import { type ContainerLike, type RegistrationLike, type WorkerLike, watchUpdates } from './pwa';

class FakeWorker implements WorkerLike {
  state = 'installing';
  readonly messages: unknown[] = [];
  private readonly listeners: Array<() => void> = [];
  postMessage(message: unknown) {
    this.messages.push(message);
  }
  addEventListener(_type: 'statechange', listener: () => void) {
    this.listeners.push(listener);
  }
  become(state: string) {
    this.state = state;
    for (const l of this.listeners) l();
  }
}

function rig(options: { controller: boolean; waiting?: FakeWorker; installing?: FakeWorker }) {
  let updateFound: (() => void) | undefined;
  let controllerChange: (() => void) | undefined;
  const registration = {
    installing: options.installing ?? null,
    waiting: options.waiting ?? null,
    update: async () => undefined,
    addEventListener: (_type: 'updatefound', listener: () => void) => {
      updateFound = listener;
    },
  } as { installing: WorkerLike | null; waiting: WorkerLike | null } & RegistrationLike;
  const container: ContainerLike = {
    controller: options.controller ? {} : null,
    addEventListener: (_type, listener) => {
      controllerChange = listener;
    },
  };
  let reloads = 0;
  const source = watchUpdates(container, registration, () => {
    reloads++;
  });
  let ready = 0;
  source.onReady(() => {
    ready++;
  });
  return {
    source,
    registration,
    ready: () => ready,
    reloads: () => reloads,
    find: (worker: FakeWorker) => {
      registration.installing = worker;
      updateFound?.();
    },
    takeOver: () => controllerChange?.(),
  };
}

describe('watchUpdates', () => {
  it('offers a new version once it has installed, and reloads after it takes over', () => {
    const r = rig({ controller: true });
    const worker = new FakeWorker();
    r.find(worker);
    expect(r.ready()).toBe(0);
    worker.become('installed');
    expect(r.ready()).toBe(1);
    r.source.apply();
    expect(worker.messages).toEqual([{ type: 'SKIP_WAITING' }]);
    expect(r.reloads()).toBe(0);
    r.takeOver();
    expect(r.reloads()).toBe(1);
  });

  it('offers a version that already waits when the page opens, also to later listeners', () => {
    const r = rig({ controller: true, waiting: new FakeWorker() });
    expect(r.ready()).toBe(1);
    let late = 0;
    r.source.onReady(() => {
      late++;
    });
    expect(late).toBe(1);
  });

  it('does not offer the first install, which takes over by itself', () => {
    const worker = new FakeWorker();
    const r = rig({ controller: false, installing: worker });
    worker.become('installed');
    expect(r.ready()).toBe(0);
    r.source.apply();
    expect(worker.messages).toEqual([]);
  });
});

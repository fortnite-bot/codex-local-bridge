import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { NativeQueueHost } from '../editor-owner/native-queue-host.cjs';

const queuePath = path.join(os.tmpdir(), 'native-readiness-fixture', 'queued-follow-ups.json');

test('a transient initial discovery failure does not permanently poison a later explicit native probe', async (t) => {
  const host = new NativeQueueHost({ queuePath });
  t.after(() => host.close());
  let discoveries = 0;
  host.validate = () => {};
  host.discover = async () => {
    discoveries++;
    if (discoveries === 1)
      throw Object.assign(Error('Synthetic initialization timeout'), {
        code: 'native_queue_unavailable',
        status: 503
      });
    return { ready: true };
  };
  await assert.rejects(
    host.withNative(() => true),
    { code: 'native_queue_unavailable' }
  );
  assert.equal(await host.withNative((native) => native.ready), true);
  assert.equal(discoveries, 2);
});

test('permanently unsupported discovery remains cached instead of querying the heap on every read', async (t) => {
  const host = new NativeQueueHost({ queuePath });
  t.after(() => host.close());
  let discoveries = 0;
  host.discover = async () => {
    discoveries++;
    throw Object.assign(Error('Synthetic incompatible interface'), {
      code: 'native_queue_unsupported'
    });
  };
  for (let n = 0; n < 4; n++)
    await assert.rejects(
      host.withNative(() => true),
      { code: 'native_queue_unsupported' }
    );
  assert.equal(discoveries, 1);
});

test('native readiness observes only connection edges and cleans function and Disposable subscriptions', async () => {
  for (const kind of ['function', 'disposable']) {
    let notify,
      disposed = 0;
    const port = {
      install() {},
      close() {},
      snapshot() {},
      compareAndSet() {},
      subscribeQueueReadiness(listener) {
        notify = listener;
        listener({ status: 'ready' });
        const stop = () => {
          disposed++;
        };
        return kind === 'function' ? stop : { dispose: stop };
      }
    };
    const host = new NativeQueueHost({ queuePath, getDraftHost: async () => port });
    const epochs = [];
    host.subscribeQueueReadiness((epoch) => epochs.push(epoch));
    await host.draftCapabilities();
    for (let n = 0; n < 20; n++) {
      notify({ status: 'ready' });
      notify({ status: 'streaming' });
    }
    assert.deepEqual(epochs, [1]);
    notify({ status: 'unavailable' });
    notify({ status: 'ready' });
    assert.deepEqual(epochs, [1, 2]);
    host.close();
    host.close();
    notify({ status: 'disconnected' });
    notify({ status: 'ready' });
    assert.equal(disposed, 1);
    assert.deepEqual(epochs, [1, 2]);
  }
});

test('closing inside the initial readiness callback disposes the returned observer without reopening the port', async () => {
  let disposed = 0,
    closed = 0;
  const port = {
    install() {},
    close() {
      closed++;
    },
    snapshot() {},
    compareAndSet() {},
    subscribeQueueReadiness(listener) {
      listener({ status: 'ready' });
      return () => {
        disposed++;
      };
    }
  };
  const host = new NativeQueueHost({ queuePath, getDraftHost: async () => port });
  host.subscribeQueueReadiness(() => host.close());
  await assert.rejects(host.draftCapabilities(), /closed/);
  assert.equal(closed, 1);
  assert.equal(disposed, 1);
});

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const auth = require('./editor-channel-auth.cjs');
const known = new Set([
  'invalid_native_queue_operation',
  'native_queue_conflict',
  'native_queue_busy',
  'native_queue_unsupported',
  'native_queue_unavailable',
  'delivery_unknown'
]);

class EditorHostClient extends EventEmitter {
  constructor({
    getConnection,
    getNativeHost,
    loadChannel,
    WebSocketClass = require('ws'),
    retryMs = 1000
  }) {
    super();
    Object.assign(this, { getConnection, getNativeHost, loadChannel, WebSocketClass, retryMs });
    this.hostId = crypto.randomUUID();
    this.started = false;
    this.attempt = 0;
    this.generation = 0;
  }
  start() {
    if (this.started) return;
    this.started = true;
    this.connect().catch(() => this.schedule());
  }
  clearQueueReadiness(generation) {
    const subscription = this.queueReadinessSubscription;
    if (!subscription || (generation !== undefined && subscription.generation !== generation))
      return;
    this.queueReadinessSubscription = null;
    try {
      subscription.stop();
    } catch {}
  }
  releaseHost(host) {
    if (arguments.length === 0) host = this.nativeHost;
    if (this.nativeHost === host) {
      this.clearQueueReadiness();
      this.nativeHost = null;
      this.nativeKey = null;
    }
    try {
      host?.close?.();
    } catch {}
  }
  schedule() {
    if (!this.started || this.retry || this.socket) return;
    this.retry = setTimeout(
      () => {
        this.retry = null;
        if (this.started) this.connect().catch(() => this.schedule());
      },
      Math.min(30000, this.retryMs * 2 ** Math.min(this.attempt++, 5))
    );
    this.retry.unref();
  }
  async connect() {
    const generation = ++this.generation;
    this.clearQueueReadiness();
    const config = await this.getConnection(),
      url = new URL(config.url);
    if (
      url.protocol !== 'ws:' ||
      !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ||
      url.pathname !== auth.endpoint ||
      url.search ||
      url.hash ||
      url.username ||
      url.password ||
      typeof config.token !== 'string' ||
      !config.token
    )
      throw Error('Invalid local editor channel configuration');
    const { SecureChannel, encryptedProtocol } = await this.loadChannel();
    let nativeHost,
      writable = false,
      queueEditingVersion = 0,
      serverQueueVersion = 0,
      nativeDispatchVersion = 0,
      nativeAdmissionVersion = 0,
      protectedUploadsVersion = 0,
      nativeReviewVersion = 0,
      nativeDraftVersion = 0,
      queueProbe = null,
      queueRevision = 0,
      readinessEpoch = 0,
      retriedEpoch = 0,
      queueFailure = null,
      queueInFlight = null,
      startQueueProbe = null,
      queuePublish = () => {};
    const current = () =>
      this.started && generation === this.generation && this.nativeHost === nativeHost;
    const retryReadyQueue = () => {
      if (
        !current() ||
        nativeDraftVersion !== 1 ||
        !startQueueProbe ||
        queueInFlight ||
        queueFailure !== 'transient' ||
        readinessEpoch <= retriedEpoch
      )
        return;
      retriedEpoch = readinessEpoch;
      startQueueProbe();
    };
    const nativeKey = JSON.stringify([config.queuePath, String(config.version || '')]);
    try {
      if (!this.started || generation !== this.generation) return;
      // Transport recovery does not retire the running editor or its native
      // binding. A capability snapshot revalidates it before the new handshake.
      if (this.nativeHost && this.nativeKey !== nativeKey) this.releaseHost();
      nativeHost = this.nativeHost || (await this.getNativeHost());
      if (!this.started || generation !== this.generation) {
        this.releaseHost(nativeHost);
        return;
      }
      this.nativeHost = nativeHost;
      this.nativeKey = nativeKey;
      nativeReviewVersion =
        typeof nativeHost.reviewSnapshot === 'function' &&
        typeof nativeHost.confirmReview === 'function'
          ? 1
          : 0;
      if (typeof nativeHost.subscribeQueueReadiness === 'function')
        try {
          const subscription = nativeHost.subscribeQueueReadiness((epoch) => {
            if (!current() || !Number.isSafeInteger(epoch) || epoch < 1 || epoch <= readinessEpoch)
              return;
            readinessEpoch = epoch;
            retryReadyQueue();
          });
          const stop =
            typeof subscription === 'function'
              ? subscription
              : typeof subscription?.dispose === 'function'
                ? () => subscription.dispose()
                : () => {};
          if (!current()) {
            stop();
            return;
          }
          this.queueReadinessSubscription = { generation, stop };
        } catch {}
      const independentDraft = typeof nativeHost.draftCapabilities === 'function';
      if (independentDraft)
        try {
          const draft = await nativeHost.draftCapabilities();
          nativeDraftVersion =
            draft?.nativeDraftVersion === 1 &&
            typeof nativeHost.draftSnapshot === 'function' &&
            typeof nativeHost.draftCompareAndSet === 'function'
              ? 1
              : 0;
        } catch {}
      if (!current()) return;
      const probeQueue = async () => {
        const probeRevision = queueRevision;
        try {
          const capabilities = await nativeHost.snapshot('bridge_queue_capabilities');
          if (
            !this.started ||
            generation !== this.generation ||
            this.nativeHost !== nativeHost ||
            queueRevision !== probeRevision
          )
            return;
          if (!independentDraft)
            nativeDraftVersion =
              capabilities.nativeDraftVersion === 1 &&
              typeof nativeHost.draftSnapshot === 'function' &&
              typeof nativeHost.draftCompareAndSet === 'function'
                ? 1
                : 0;
          queueFailure = null;
          queueEditingVersion = capabilities.queueEditingVersion === 2 ? 2 : 0;
          writable = queueEditingVersion === 2;
          serverQueueVersion =
            writable &&
            capabilities.serverQueueVersion === 1 &&
            typeof nativeHost.serverQueueInfo === 'function' &&
            typeof nativeHost.observeServerQueue === 'function'
              ? 1
              : 0;
          nativeDispatchVersion =
            writable &&
            capabilities.nativeDispatchVersion === 1 &&
            typeof nativeHost.dispatch === 'function'
              ? 1
              : 0;
          nativeAdmissionVersion =
            writable &&
            capabilities.nativeAdmissionVersion === 2 &&
            typeof nativeHost.admit === 'function'
              ? 2
              : 0;
          protectedUploadsVersion = writable && capabilities.protectedUploadsVersion === 1 ? 1 : 0;
        } catch (failure) {
          if (
            !this.started ||
            generation !== this.generation ||
            this.nativeHost !== nativeHost ||
            queueRevision !== probeRevision
          )
            return;
          queueFailure =
            failure?.code === 'native_queue_unavailable' || failure?.status === 503
              ? 'transient'
              : 'permanent';
          writable = false;
          queueEditingVersion = 0;
          serverQueueVersion = 0;
          nativeDispatchVersion = 0;
          nativeAdmissionVersion = 0;
          protectedUploadsVersion = 0;
          if (nativeReviewVersion !== 1 && nativeDraftVersion !== 1) this.releaseHost(nativeHost);
        }
      };
      startQueueProbe = () => {
        if (queueInFlight) return queueInFlight;
        if (!current()) return Promise.resolve();
        const operation = probeQueue();
        queueInFlight = operation;
        operation
          .finally(() => {
            if (queueInFlight !== operation) return;
            queueInFlight = null;
            queuePublish();
            retryReadyQueue();
          })
          .catch(() => {});
        return operation;
      };
      if (nativeDraftVersion === 1) queueProbe = startQueueProbe();
      else await startQueueProbe();
    } catch {
      writable = false;
      queueEditingVersion = 0;
      if (nativeReviewVersion !== 1 && nativeDraftVersion !== 1) this.releaseHost(nativeHost);
    }
    if (!this.started || generation !== this.generation) {
      this.releaseHost(nativeHost);
      return;
    }
    const channel = new SecureChannel('client'),
      offer = Buffer.from(await channel.offer()),
      headers = auth.upgradeHeaders(config.token),
      nonce = headers['x-bridge-editor-nonce'];
    if (!this.started || generation !== this.generation) {
      this.releaseHost(nativeHost);
      return;
    }
    const ws = (this.socket = new this.WebSocketClass(url.href, encryptedProtocol, {
      headers,
      maxPayload: 18 * 1024 * 1024,
      perMessageDeflate: false
    }));
    let reply,
      authenticated = false,
      online = false,
      pending = 0,
      decoding = 0,
      receiving = Promise.resolve(),
      uploadSequence = 0;
    const uploadPending = new Map();
    const deadline = setTimeout(() => {
      if (!online) ws.terminate();
    }, 10000);
    deadline.unref();
    const send = async (frame) => {
      if (ws.readyState !== 1 || ws.bufferedAmount > 1024 * 1024)
        throw Error('Editor channel closed');
      const bytes = await channel.seal(frame);
      if (ws.readyState !== 1) throw Error('Editor channel closed');
      ws.send(bytes);
    };
    ws.on('open', () => ws.send(offer));
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      this.clearQueueReadiness(generation);
      clearTimeout(deadline);
      for (const entry of uploadPending.values()) {
        clearTimeout(entry.timer);
        entry.reject(
          Object.assign(Error('Protected image connection closed.'), {
            code: 'native_queue_unavailable'
          })
        );
      }
      uploadPending.clear();
      if (this.socket !== ws) return;
      this.socket = null;
      this.emit('offline');
      this.schedule();
    });
    const readImages = async (ids, requestId) => {
      if (
        !Array.isArray(ids) ||
        ids.length > 4 ||
        new Set(ids).size !== ids.length ||
        ids.some(
          (id) =>
            typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
        )
      )
        throw Object.assign(Error('Invalid image IDs.'), {
          code: 'invalid_native_queue_operation'
        });
      const images = [];
      for (const uploadId of ids) {
        const image = await new Promise((resolve, reject) => {
          const id = ++uploadSequence,
            timer = setTimeout(() => {
              uploadPending.delete(id);
              reject(
                Object.assign(Error('Protected image timed out.'), {
                  code: 'native_queue_unavailable'
                })
              );
            }, 15000);
          uploadPending.set(id, { uploadId, resolve, reject, timer });
          send({ type: 'upload', id, requestId, uploadId }).catch(() => {
            clearTimeout(timer);
            uploadPending.delete(id);
            reject(
              Object.assign(Error('Protected image connection closed.'), {
                code: 'native_queue_unavailable'
              })
            );
          });
        });
        images.push({
          id: uploadId,
          src: 'data:' + image.mime + ';base64,' + Buffer.from(image.binary).toString('base64')
        });
      }
      return images;
    };
    const capabilityFrame = () => ({
      type: 'capabilities',
      writable,
      queueEditingVersion,
      serverQueueVersion,
      nativeDispatchVersion,
      nativeAdmissionVersion,
      protectedUploadsVersion,
      nativeReviewVersion,
      nativeDraftVersion
    });
    const publishCapabilities = async () => {
      if (
        !online ||
        !this.started ||
        generation !== this.generation ||
        this.socket !== ws ||
        ws.readyState !== 1
      )
        return;
      await send(capabilityFrame());
    };
    queuePublish = () => {
      publishCapabilities().catch(() => {});
    };
    const handleRequest = async (frame) => {
      try {
        if (
          !writable &&
          !(
            nativeReviewVersion === 1 && ['reviewSnapshot', 'confirmReview'].includes(frame.method)
          ) &&
          !(
            nativeDraftVersion === 1 &&
            ['draftSnapshot', 'draftCompareAndSet'].includes(frame.method)
          )
        )
          throw Object.assign(Error('Native queue controls are unavailable.'), {
            code: 'native_queue_unsupported',
            status: 409
          });
        if (['reviewSnapshot', 'confirmReview'].includes(frame.method) && nativeReviewVersion !== 1)
          throw Object.assign(Error('Native review is unavailable.'), {
            code: 'native_queue_unsupported'
          });
        const serverMethod = ['serverQueueInfo', 'observeServerQueue'].includes(frame.method);
        if (serverMethod && serverQueueVersion !== 1)
          throw Object.assign(Error('Native server queue observation is unavailable.'), {
            code: 'native_queue_unavailable'
          });
        if (frame.method === 'dispatch' && nativeDispatchVersion !== 1)
          throw Object.assign(Error('Native queued dispatch is unavailable.'), {
            code: 'native_queue_unsupported'
          });
        if (frame.method === 'admit' && nativeAdmissionVersion !== 2)
          throw Object.assign(Error('Native queue admission is unavailable.'), {
            code: 'native_queue_unsupported'
          });
        if (
          ['draftSnapshot', 'draftCompareAndSet'].includes(frame.method) &&
          nativeDraftVersion !== 1
        )
          throw Object.assign(Error('Live draft controls are unavailable.'), {
            code: 'native_queue_unsupported'
          });
        const result =
          frame.method === 'admit'
            ? await nativeHost.admit(frame.params, {
                readImages: (ids) => readImages(ids, frame.id)
              })
            : frame.method === 'snapshot'
              ? await nativeHost.snapshot(frame.params.threadId)
              : ['mutate', 'dispatch', 'admit', 'confirmReview', 'draftCompareAndSet'].includes(
                    frame.method
                  )
                ? await nativeHost[frame.method](frame.params)
                : await nativeHost[frame.method](frame.params.threadId);
        await send({ type: 'reply', id: frame.id, result });
      } catch (failure) {
        const code = known.has(failure.code)
          ? failure.code
          : ['mutate', 'dispatch', 'admit', 'confirmReview', 'draftCompareAndSet'].includes(
                frame.method
              )
            ? 'delivery_unknown'
            : 'native_queue_unavailable';
        await send({
          type: 'reply',
          id: frame.id,
          error: {
            code,
            message: known.has(failure.code)
              ? String(failure.message).slice(0, 300)
              : 'Native queue operation could not be confirmed.'
          }
        }).catch(() => {});
        if (
          code === 'native_queue_unsupported' &&
          writable &&
          !['admit', 'draftSnapshot', 'draftCompareAndSet'].includes(frame.method)
        ) {
          queueRevision++;
          writable = false;
          queueEditingVersion = 0;
          serverQueueVersion = 0;
          nativeDispatchVersion = 0;
          nativeAdmissionVersion = 0;
          protectedUploadsVersion = 0;
          if (nativeDraftVersion !== 1 && nativeReviewVersion !== 1) this.releaseHost(nativeHost);
          else nativeHost?.detachServerQueue?.();
          await publishCapabilities().catch(() => {});
        }
      } finally {
        pending--;
      }
    };
    ws.on('message', (raw, binary) => {
      if (!binary || ++decoding > 32) return ws.close(1008);
      receiving = receiving
        .then(async () => {
          if (!channel.ready) {
            reply = Buffer.from(raw);
            await channel.handshake(raw);
            return;
          }
          const frame = await channel.open(raw);
          if (!authenticated) {
            if (
              frame.type !== 'serverProof' ||
              !auth.equal(
                frame.proof,
                auth.channelProof(config.token, 'server', nonce, offer, reply)
              )
            )
              throw Error('Invalid editor server proof');
            authenticated = true;
            await send({
              type: 'clientProof',
              proof: auth.channelProof(config.token, 'client', nonce, offer, reply)
            });
            await send({
              type: 'hello',
              hostId: this.hostId,
              pid: process.pid,
              queuePath: config.queuePath,
              writable,
              queueEditingVersion,
              serverQueueVersion,
              nativeDispatchVersion,
              nativeAdmissionVersion,
              protectedUploadsVersion,
              nativeReviewVersion,
              nativeDraftVersion,
              version: String(config.version || ''),
              companionVersion: String(config.companionVersion || '')
            });
            reply = null;
            return;
          }
          if (!online) {
            if (frame.type !== 'helloAck') throw Error('Editor hello was not accepted');
            if (frame.serverQueueEnabled !== true) nativeHost?.detachServerQueue?.();
            online = true;
            this.attempt = 0;
            clearTimeout(deadline);
            this.emit('online', { writable });
            if (queueProbe) queueProbe.then(() => publishCapabilities()).catch(() => {});
            return;
          }
          if (frame.type === 'uploadReply') {
            const entry = uploadPending.get(frame.id);
            if (!entry) return;
            uploadPending.delete(frame.id);
            clearTimeout(entry.timer);
            if (
              frame.error ||
              frame.uploadId !== entry.uploadId ||
              !['image/png', 'image/jpeg', 'image/webp'].includes(frame.mime) ||
              !(frame.binary instanceof Uint8Array) ||
              !frame.binary.length ||
              frame.binary.length > 16 * 1024 * 1024
            )
              entry.reject(
                Object.assign(Error('Protected image could not be verified.'), {
                  code: 'native_queue_unavailable'
                })
              );
            else entry.resolve(frame);
            return;
          }
          if (
            frame.type !== 'request' ||
            !Number.isSafeInteger(frame.id) ||
            frame.id < 1 ||
            ![
              'snapshot',
              'mutate',
              'dispatch',
              'admit',
              'serverQueueInfo',
              'observeServerQueue',
              'reviewSnapshot',
              'confirmReview',
              'draftSnapshot',
              'draftCompareAndSet'
            ].includes(frame.method) ||
            !frame.params ||
            typeof frame.params !== 'object' ||
            Array.isArray(frame.params) ||
            pending >= 16
          )
            throw Error('Invalid native queue request');
          if (!this.started || this.socket !== ws) return;
          if (
            !['mutate', 'dispatch', 'admit', 'confirmReview', 'draftCompareAndSet'].includes(
              frame.method
            ) &&
            (Object.keys(frame.params).length !== 1 || typeof frame.params.threadId !== 'string')
          )
            throw Error('Invalid queue snapshot request');
          pending++;
          handleRequest(frame).catch(() => ws.close(1008));
        })
        .catch(() => ws.close(1008))
        .finally(() => {
          decoding--;
        });
    });
  }
  refresh() {
    if (!this.started) return;
    this.generation++;
    clearTimeout(this.retry);
    this.retry = null;
    const ws = this.socket;
    this.socket = null;
    this.releaseHost();
    ws?.terminate();
    this.connect().catch(() => this.schedule());
  }
  stop() {
    this.started = false;
    this.generation++;
    clearTimeout(this.retry);
    this.retry = null;
    const ws = this.socket;
    this.socket = null;
    this.releaseHost();
    ws?.terminate();
  }
}
module.exports = { EditorHostClient };

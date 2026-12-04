import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { HttpError } from './journal.mjs';
import { checkId, checkText } from './validation.mjs';
import { readProtectedFile, writeProtectedFile } from './protected-storage.mjs';

export const publicSupervisorGroup = (group) => ({
  parentThreadId: group.parentThreadId,
  workspace: group.workspace,
  createdAt: group.createdAt,
  closed: group.closed,
  workers: group.workers.map(
    ({ slot, title, state, threadId, turnId, previousState, waitingForInput }) => ({
      slot,
      title,
      state,
      threadId,
      turnId,
      waitingForInput: waitingForInput === true,
      ...(previousState ? { previousState } : {})
    })
  )
});
const uncertain = () =>
  new HttpError(
    409,
    'A supervisor action needs reconciliation; it will not be automatically repeated.',
    'delivery_unknown'
  );

// Real app-server chats, never native Codex subagents. All control entry points
// are authenticated/signed by the server before reaching this component.
export class BridgeSupervisor {
  constructor({
    runtime,
    cipher,
    service,
    emit = () => {},
    freeMemory = () => os.freemem(),
    reserveBytes = 1024 ** 3,
    workerBytes = 128 * 1024 ** 2,
    isMaintenance = () => false
  }) {
    Object.assign(this, {
      file: path.join(runtime, 'supervisors.json'),
      cipher,
      service,
      emit,
      freeMemory,
      reserveBytes,
      workerBytes,
      isMaintenance
    });
    this.operation = Promise.resolve();
    this.groups = [];
    if (fs.existsSync(this.file)) {
      const state = JSON.parse(readProtectedFile(this.file, cipher));
      if (state.version !== 1 || !Array.isArray(state.groups) || state.groups.length > 200)
        throw Error('Unsupported supervisor state; existing chats were not changed.');
      this.groups = state.groups;
      for (const group of this.groups)
        for (const worker of group.workers) {
          if (['creating', 'starting', 'sending'].includes(worker.state))
            worker.state = 'uncertain';
        }
    }
  }
  save() {
    try {
      writeProtectedFile(
        this.file,
        Buffer.from(JSON.stringify({ version: 1, groups: this.groups })),
        this.cipher
      );
    } catch {
      this.storageError = true;
      throw new HttpError(503, 'Supervisor storage is unavailable. Existing chats were kept.');
    }
  }
  serial(action) {
    const operation = this.operation.then(() => {
      if (this.storageError)
        throw new HttpError(503, 'Supervisor storage needs repair before further actions.');
      return action();
    });
    this.operation = operation.catch(() => {});
    return operation;
  }
  list(parentThreadId) {
    if (parentThreadId !== undefined) checkId(parentThreadId);
    return {
      data: this.groups
        .filter((g) => !parentThreadId || g.parentThreadId === parentThreadId)
        .map(publicSupervisorGroup),
      memory: this.memory()
    };
  }
  memory(count = 0) {
    const availableBytes = this.freeMemory(),
      requiredBytes = this.reserveBytes + count * this.workerBytes;
    return {
      availableBytes,
      requiredBytes,
      sufficient: availableBytes >= requiredBytes,
      reserveBytes: this.reserveBytes,
      perWorkerBytes: this.workerBytes
    };
  }
  group(parentThreadId) {
    checkId(parentThreadId);
    const group = this.groups.find((g) => g.parentThreadId === parentThreadId && !g.closed);
    if (!group) throw new HttpError(404, 'No open Bridge supervisor team for this chat.');
    return group;
  }
  changed(group, passive = false) {
    if (passive && this.isMaintenance()) this.dirty = true;
    else this.save();
    this.emit({
      method: 'bridge/supervisorChanged',
      params: { threadId: group.parentThreadId, group: publicSupervisorGroup(group) }
    });
  }
  flush() {
    if (this.dirty) {
      this.save();
      this.dirty = false;
    }
  }
  create(body) {
    return this.serial(async () => {
      if (body.activation !== 'bridge-supervisor')
        throw new HttpError(
          400,
          'Explicit Bridge supervisor activation is required. Native Codex agents are unchanged.'
        );
      checkId(body.parentThreadId);
      if (!Array.isArray(body.workers) || body.workers.length < 1 || body.workers.length > 3)
        throw new HttpError(400, 'Choose one to three real subchats.');
      for (const task of body.workers) {
        checkText(task.text);
        if (typeof task.title !== 'string' || !task.title.trim() || task.title.length > 120)
          throw new HttpError(400, 'Each subchat needs a short title.');
      }
      if (this.groups.some((g) => g.workers.some((w) => w.threadId === body.parentThreadId)))
        throw new HttpError(403, 'A worker cannot create another supervisor team.');
      if (this.groups.some((g) => !g.closed))
        throw new HttpError(
          409,
          'An open supervisor team already exists. Reuse its subchats or close that team first.'
        );
      if (this.groups.length >= 200)
        throw new HttpError(
          409,
          'The supervisor archive needs reviewed maintenance before creating another team.'
        );
      if (!this.memory(body.workers.length).sufficient)
        throw new HttpError(
          409,
          'Not enough available memory for the requested subchats. No chats were started.',
          'supervisor_memory_low'
        );
      const service = this.service();
      if (
        !service ||
        !service.config.workspaces.some(
          (w) =>
            typeof body.workspace === 'string' &&
            path.resolve(w).toLowerCase() === path.resolve(body.workspace).toLowerCase()
        )
      )
        throw new HttpError(400, 'Choose a configured workspace.');
      // Passive metadata read: the supervising editor keeps its existing writer.
      const parent = await service.rpc.request('thread/read', {
        threadId: body.parentThreadId,
        includeTurns: false
      });
      if (!parent?.thread || parent.thread.id !== body.parentThreadId)
        throw new HttpError(404, 'The main chat was not found.');
      const group = {
        parentThreadId: body.parentThreadId,
        workspace: body.workspace,
        createdAt: new Date().toISOString(),
        closed: false,
        workers: body.workers.map((task, index) => ({
          slot: index + 1,
          title: task.title.trim(),
          taskText: task.text,
          state: 'reserved',
          threadId: null,
          turnId: null
        }))
      };
      this.groups.push(group);
      this.changed(group);
      for (let index = 0; index < group.workers.length; index++) {
        const worker = group.workers[index];
        worker.state = 'creating';
        this.changed(group);
        try {
          const result = await service.create(
            {
              workspace: body.workspace,
              title: 'Bridge worker · ' + worker.title,
              text: body.workers[index].text
            },
            {
              onCreated: (id) => {
                worker.threadId = id;
                worker.state = 'starting';
                this.changed(group);
              }
            }
          );
          worker.threadId = result.threadId;
          worker.turnId = result.turnId;
          if (['creating', 'starting'].includes(worker.state))
            worker.state = result.status === 'completed' ? 'idle' : 'running';
          this.changed(group);
        } catch (error) {
          worker.threadId = error.threadId || worker.threadId;
          worker.state = 'uncertain';
          this.changed(group);
          throw uncertain(error);
        }
      }
      return publicSupervisorGroup(group);
    });
  }
  prompt(parentThreadId, body) {
    return this.serial(async () => {
      const group = this.group(parentThreadId),
        worker = group.workers.find((w) => w.threadId === body.threadId);
      if (
        !worker ||
        ['reserved', 'creating', 'starting', 'sending', 'uncertain'].includes(worker.state)
      )
        throw new HttpError(409, 'Choose a known subchat with reconciled delivery state.');
      checkText(body.text);
      const previous = worker.state;
      worker.state = 'sending';
      worker.pendingTask = { text: body.text, requestId: body.requestId };
      const eventVersion = worker.eventVersion || 0;
      const previousTurnId = worker.turnId;
      this.changed(group);
      try {
        const result = await this.service().send(worker.threadId, {
          text: body.text,
          mode: 'queue',
          requestId: body.requestId
        });
        // A fast turn can start and finish before admission acknowledges it.
        if ((worker.eventVersion || 0) === eventVersion || worker.turnId === previousTurnId)
          worker.state = result.turnId ? 'running' : 'queued';
        worker.turnId = result.turnId || worker.turnId;
        delete worker.pendingTask;
        this.changed(group);
        return result;
      } catch (error) {
        // Even a disconnected caller cannot authorize a duplicate worker task.
        worker.state = 'uncertain';
        worker.previousState = previous;
        this.changed(group);
        throw uncertain(error);
      }
    });
  }
  close(parentThreadId) {
    return this.serial(async () => {
      const group = this.group(parentThreadId);
      if (
        group.workers.some(
          (w) => w.waitingForInput || !['idle', 'failed', 'stopped', 'reserved'].includes(w.state)
        )
      )
        throw new HttpError(
          409,
          'Finish or explicitly stop running subchats and reconcile uncertain actions before closing the team.'
        );
      group.closed = true;
      for (const worker of group.workers) delete worker.taskText;
      this.changed(group);
      return publicSupervisorGroup(group);
    });
  }
  stop(parentThreadId, body) {
    return this.serial(async () => {
      const group = this.group(parentThreadId),
        worker = group.workers.find((w) => w.threadId === body.threadId);
      if (!worker || !body.turnId || worker.turnId !== body.turnId)
        throw new HttpError(409, 'The subchat turn changed. Refresh before stopping it.');
      const result = await this.service().stop(worker.threadId, body.turnId);
      worker.state = 'stopped';
      this.changed(group);
      return result;
    });
  }
  observe(event) {
    const id = event.params?.threadId || event.params?.thread?.id;
    if (!id || event.method.startsWith('bridge/supervisor')) return;
    const group = this.groups.find((g) => !g.closed && g.workers.some((w) => w.threadId === id));
    if (!group) return;
    const worker = group.workers.find((w) => w.threadId === id),
      turn = event.params?.turn;
    if (['bridge/approval', 'bridge/requestResolved'].includes(event.method)) {
      worker.waitingForInput = Boolean(this.service()?.approvalViews?.(id)?.length);
      this.changed(group, true);
    }
    if (
      event.method === 'thread/status/changed' &&
      Array.isArray(event.params.status?.activeFlags)
    ) {
      worker.waitingForInput = event.params.status.activeFlags.includes('waitingOnApproval');
      this.changed(group, true);
    }
    if (event.method === 'turn/started') {
      worker.waitingForInput = false;
      worker.eventVersion = (worker.eventVersion || 0) + 1;
      worker.state = 'running';
      worker.turnId = turn?.id || event.params.turnId;
      this.changed(group, true);
    } else if (
      event.method === 'turn/completed' &&
      (!worker.turnId || worker.turnId === (turn?.id || event.params.turnId))
    ) {
      worker.eventVersion = (worker.eventVersion || 0) + 1;
      worker.waitingForInput = false;
      if (worker.state !== 'queued')
        worker.state =
          turn?.status === 'failed'
            ? 'failed'
            : turn?.status === 'interrupted'
              ? 'stopped'
              : 'idle';
      this.changed(group, true);
    }
    if (
      /^(?:turn\/(started|completed)|item\/(started|completed|agentMessage\/delta|plan\/delta|commandExecution\/outputDelta))$/.test(
        event.method
      )
    ) {
      this.emit({
        method: 'bridge/supervisorActivity',
        params: {
          threadId: group.parentThreadId,
          childThreadId: id,
          title: worker.title,
          method: event.method,
          turnId: worker.turnId
        }
      });
    }
  }
}

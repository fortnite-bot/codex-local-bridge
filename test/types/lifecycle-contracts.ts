import type {QueuePorts, RequestPorts} from '../../src/lifecycle-contracts.js';

declare const queue: QueuePorts;
queue.rpc.request('thread/queue/start', {threadId:'fixture', queuedSubmissionId:'queued'});
// @ts-expect-error Automatic queue activation must not gain a steer operation.
queue.rpc.request('turn/steer', {threadId:'fixture'});
// @ts-expect-error An active turn port returns a turn identity, not text.
const wrongActiveTurn: QueuePorts['activeTurn'] = async () => 'running';

declare const requests: RequestPorts;
requests.send('fixture', {text:'answer', mode:'queue', requestId:'receipt'});
// @ts-expect-error Saved answers use Queue, never automatic Steer.
requests.send('fixture', {text:'answer', mode:'steer', requestId:'receipt'});
void wrongActiveTurn;

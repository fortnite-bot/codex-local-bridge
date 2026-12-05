export interface QueueReceipt {
  id?: string;
  state: 'pending' | 'complete' | 'uncertain' | 'rejected';
  operation?: string;
  at?: string;
  requestedAt?: string;
  result?: { threadId?: string; queuedId?: string; turnId?: string; status?: string };
}
export interface BridgeEvent {
  method: string;
  params: Record<string, unknown>;
}
export interface QueuedInputPart {
  type: string;
  text?: string;
  text_elements?: unknown[];
  [key: string]: unknown;
}
export interface QueuedMessage {
  id: string;
  source?: string;
  input?: QueuedInputPart[];
  [key: string]: unknown;
}
export interface QueueControlCapabilities {
  nativeControls?: boolean;
  nativeDispatch?: boolean;
  nativeRevision?: string;
  nativeReorder?: boolean;
}
export type QueueMethod =
  'thread/queue/list' | 'thread/queue/start' | 'thread/turns/list' | 'thread/loaded/list';
export interface QueueEntry {
  id: string;
  clientUserMessageId?: string;
}
export interface QueueReplies {
  'thread/queue/list': { data: QueueEntry[]; nextCursor?: string | null };
  'thread/queue/start': unknown;
  'thread/turns/list': { data: Array<{ id: string; status: string }> };
  'thread/loaded/list': { data: string[]; nextCursor?: string | null };
}
export interface QueuePorts {
  rpc: {
    request<M extends QueueMethod>(
      method: M,
      params: Record<string, unknown>
    ): Promise<QueueReplies[M]>;
  };
  config: { nativeServerQueue?: boolean };
  getEditorQueue(): { failedThreads?(): Promise<string[]> } | undefined;
  getEditorHosts(): { observeServerQueue?(threadId: string): Promise<unknown> } | undefined;
  activeTurn(threadId: string): Promise<{ id: string } | null>;
  attach(threadId: string): Promise<unknown>;
  isDisposed(): boolean;
  queueIdleMs: number;
}
export interface RequestRecord {
  id: string;
  rpcId: RpcId;
  method: string;
  params: Record<string, any>;
  status: 'pending' | 'sending' | 'unknown' | 'unverified';
  receivedAt: string;
}
export type RpcId = string | number | null;
export interface RequestEnvelope {
  id: RpcId;
  method: string;
  params: Record<string, any>;
}
export interface RequestSnapshot {
  threadIds: string[];
  requestIds: RpcId[];
  complete?: boolean;
}
export interface AnswerBody {
  threadId?: string;
  requestId: string;
  answers?: Record<string, string>;
  decision?: string;
  scope?: string;
  permissions?: unknown;
}
export interface RequestPorts {
  rpc: {
    epoch: number;
    respond(id: unknown, response: unknown): Promise<unknown>;
    canRespond?(id: unknown): boolean;
  };
  savedQuestions: import('./saved-questions.mjs').SavedQuestions;
  read(threadId: string): Promise<unknown>;
  send(
    threadId: string,
    input: { text: string; mode: 'queue'; requestId: string }
  ): Promise<unknown>;
  requestScope: string;
}

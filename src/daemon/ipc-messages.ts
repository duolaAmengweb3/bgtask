/** Worker → Daemon 消息 */
export type WorkerMessage =
  | { type: 'stat'; event: 'trigger' }
  | { type: 'stat'; event: 'order_executed' }
  | { type: 'stat'; event: 'skipped_by_strategy' }
  | { type: 'heartbeat'; timestamp: number }
  | { type: 'error'; message: string };

/** CLI → Daemon 请求 */
export type DaemonRequest =
  | { action: 'startTask'; template: string; config: Record<string, unknown> }
  | { action: 'stopTask'; taskId: string }
  | { action: 'listTasks' }
  | { action: 'getStatus'; taskId: string }
  | { action: 'shutdown' };

/** Daemon → CLI 响应 */
export interface DaemonResponse {
  success: boolean;
  data?: unknown;
  error?: string;
}

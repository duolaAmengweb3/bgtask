export interface ToolResult<T = unknown> {
  success: boolean;
  data: T;
  error?: string;
}

/**
 * 所有对 Bitget 的调用都通过此接口。
 * 实现方可以是 bitget-core 直接调用、bgc CLI、或 REST API。
 */
export interface BitgetProvider {
  readonly name: string;

  /** 调用一个 Bitget 工具 */
  call<T = unknown>(
    module: string,
    tool: string,
    params?: Record<string, string | number | boolean>
  ): Promise<ToolResult<T>>;

  /** 检查 Provider 是否可用 */
  check(): Promise<{ available: boolean; detail: string }>;
}

// What a call to the server threw: the server's answer with its status, or nothing when the
// server was not reached at all. Every module that reads a refusal reads it this way.

export type Refusal = { status: number; body: Record<string, any> };

export function refusal(error: unknown): Refusal | null {
  const status = (error as { response?: { status?: unknown } } | null)?.response?.status;

  return typeof status === 'number' ? { status, body: ((error as { response?: { data?: unknown } }).response?.data ?? {}) as Record<string, any> } : null;
}

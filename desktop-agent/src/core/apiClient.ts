import axios, { AxiosAdapter, AxiosInstance } from 'axios';
import type { Agent } from 'https';

export type LoginResponse = {
  status: 'success';
  user: {
    id: number;
    name: string;
    email: string;
    roles: string[];
  };
  authorization: {
    token: string;
    type: 'bearer';
    expires_in: number;
  };
};

export class ApiClient {
  private client: AxiosInstance;

  /**
   * Set by the app: replaces the sign-in token when the server refuses the
   * one a request was sent with. Resolves false when the person has to sign
   * in again.
   */
  renewToken: (() => Promise<boolean>) | null = null;

  /** `baseUrl` is null until a server is chosen (the first run): such a client sends nothing anywhere. */
  constructor(private baseUrl: string | null, adapter?: AxiosAdapter, options: { httpsAgent?: Agent } = {}) {
    this.client = axios.create({
      baseURL: baseUrl ?? undefined,
      timeout: 30000,
      headers: { 'Content-Type': 'application/json' },
      ...(adapter ? { adapter } : {}),
      // Believes the authority the person trusted, and no other (core/config/certificatePin.ts)
      ...(options.httpsAgent ? { httpsAgent: options.httpsAgent } : {}),
    });

    // There is no address in the agent to fall back to: a call made before a server is chosen fails here
    this.client.interceptors.request.use((config) => {
      if (!this.baseUrl && !/^https?:\/\//i.test(String(config.url ?? ''))) throw new Error('No server has been chosen for this install.');

      return config;
    });
    this.client.interceptors.response.use(undefined, (error) => this.retryWithRenewedToken(error));
  }

  /**
   * Asks the server for a new token in place of this one, which may already
   * have run out. Throws when the server refuses it or cannot be reached.
   */
  async renewSignIn(current: string): Promise<{ token: string; expires_in: number }> {
    const res = await this.client.post(
      '/auth/refresh',
      {},
      { headers: { Authorization: `Bearer ${current}` } },
    );

    return res.data.authorization;
  }

  /**
   * A request the server refused because of its token is sent once more with
   * a new token. Signing in and renewing are never retried.
   */
  private async retryWithRenewedToken(error: any): Promise<unknown> {
    const config = error?.config;
    const status = error?.response?.status;
    const isSignInCall = /\/auth\/(login|refresh)$/.test(String(config?.url));

    if (status !== 401 || !this.renewToken || config?.gate1Retried || isSignInCall) {
      throw error;
    }

    config.gate1Retried = true;

    if (!(await this.renewToken())) throw error;

    config.headers = {
      ...(config.headers ?? {}),
      Authorization: this.client.defaults.headers.common.Authorization,
    };

    return this.client.request(config);
  }

  async reportIssue(payload: {
    device_id: string;
    issue_id: string;
    severity: string;
    code: string;
    message: string;
    data?: unknown;
    created_at_iso?: string;
    server_session_id?: string | null;
    event_id?: number | null;
  }): Promise<any> {
    const res = await this.client.post('/issues/report', payload);
    return res.data;
  }

  setServer(baseUrl: string, httpsAgent?: Agent) {
    this.baseUrl = baseUrl;
    this.client.defaults.baseURL = baseUrl;

    if (httpsAgent) this.client.defaults.httpsAgent = httpsAgent;
    else delete this.client.defaults.httpsAgent;
  }

  setToken(token: string | null) {
    if (token) {
      this.client.defaults.headers.common.Authorization = `Bearer ${token}`;
    } else {
      delete this.client.defaults.headers.common.Authorization;
    }
  }

  /** Names this device to the server on every call of the device flow (03, section 2). */
  setDevice(agentId: string | null) {
    if (agentId) {
      this.client.defaults.headers.common['X-Agent-Id'] = agentId;
    } else {
      delete this.client.defaults.headers.common['X-Agent-Id'];
    }
  }

  /**
   * Registers this device, or finds it again. Throws the server's refusal
   * (409 for a device that is someone else's, 403 for one withdrawn), which
   * core/device/enrolment.ts reads.
   */
  async enrolDevice(payload: Record<string, unknown>): Promise<any> {
    const res = await this.client.post('/agent/enrol', payload);
    return res.data;
  }

  /** Everything a device needs in one answer: the meeting and the policies. */
  async deviceConfig(): Promise<any> {
    const res = await this.client.get('/agent/device/config');
    return res.data;
  }

  async deviceHeartbeat(payload: Record<string, unknown>): Promise<any> {
    const res = await this.client.post('/agent/device/heartbeat', payload);
    return res.data;
  }

  /* Cards and their custody (03, section 3). The refusals are read by core/cards/registry.ts. */
  async cardSeen(sighting: Record<string, unknown>): Promise<any> {
    const res = await this.client.post('/agent/cards/seen', sighting);
    return res.data;
  }

  async cardRegister(payload: Record<string, unknown>): Promise<any> {
    const res = await this.client.post('/agent/cards', payload);
    return res.data;
  }

  async cardRelink(cardId: number, payload: Record<string, unknown>): Promise<any> {
    const res = await this.client.post(`/agent/cards/${cardId}/relink`, payload);
    return res.data;
  }

  async cardCustody(cardId: number, payload: Record<string, unknown>): Promise<any> {
    const res = await this.client.post(`/agent/cards/${cardId}/custody`, payload);
    return res.data;
  }

  async cardQuarantine(cardId: number, payload: Record<string, unknown>): Promise<any> {
    const res = await this.client.post(`/agent/cards/${cardId}/quarantine`, payload);
    return res.data;
  }

  /* Clearing a card (03, section 4; 04, section 6). The report of what was deleted goes
   * through request(), by core/ingest/clear.ts. */
  async cardReleaseCheck(cardId: number): Promise<any> {
    const res = await this.client.get(`/agent/cards/${cardId}/release-check`);
    return res.data;
  }

  /* Ingest (03, section 4). What a session reports as it goes is sent through request(),
   * in order, by core/ingest/reports.ts: only what the agent needs an answer to is here. */
  async ingestStart(payload: Record<string, unknown>): Promise<any> {
    const res = await this.client.post('/agent/ingest-sessions', payload);
    return res.data;
  }

  async ingestProgress(sessionId: number, payload: Record<string, unknown>): Promise<any> {
    const res = await this.client.post(`/agent/ingest-sessions/${sessionId}/progress`, payload);
    return res.data;
  }

  /* Tagging (03, section 5): what this device holds, the form, a save with its revision, a clip set
   * aside and taken back, and the report that a file was renamed. Each throws the server's refusal
   * as it came, which core/tagging/queue.ts reads. */
  async agentClips(params: { event_id?: number; status?: string } = {}): Promise<any> {
    const res = await this.client.get('/agent/clips', { params });
    return res.data;
  }

  async agentTagForm(): Promise<any> {
    const res = await this.client.get('/agent/tag-form');
    return res.data;
  }

  async agentTag(mediaId: string, payload: Record<string, unknown>): Promise<any> {
    const res = await this.client.post(`/agent/clips/${encodeURIComponent(mediaId)}/tag`, payload);
    return res.data;
  }

  async agentDiscard(mediaId: string, payload: Record<string, unknown>): Promise<any> {
    const res = await this.client.post(`/agent/clips/${encodeURIComponent(mediaId)}/discard`, payload);
    return res.data;
  }

  async agentUndiscard(mediaId: string): Promise<any> {
    const res = await this.client.post(`/agent/clips/${encodeURIComponent(mediaId)}/undiscard`);
    return res.data;
  }

  async agentRenamed(mediaId: string, payload: Record<string, unknown>): Promise<any> {
    const res = await this.client.post(`/agent/clips/${encodeURIComponent(mediaId)}/renamed`, payload);
    return res.data;
  }

  /** The computer saw the copy of a clip disappear (03, section 5). */
  async agentDeleted(mediaId: string, payload: { path: string; detected_at: string }): Promise<any> {
    const res = await this.client.post(`/agent/clips/${encodeURIComponent(mediaId)}/deleted`, payload);
    return res.data;
  }

  /** A file a person put in the working folder, hashed in full (03, section 4; 04, section 9). */
  async manualCopies(files: Array<{ name: string; path: string; size_bytes: number; sha256: string; mtime: number }>): Promise<any> {
    const res = await this.client.post('/agent/manual-copies', { files });
    return res.data;
  }

  /* The upload of a renamed clip, in pieces (03, section 6): asking for the upload, a piece as
   * it is with its token and offset, the last call, and one that takes the upload back. Each
   * throws the server's refusal as it came, which core/sync/uploadQueue.ts reads. */
  async uploadInit(mediaId: string, payload: { size_bytes: number; sha256: string }): Promise<any> {
    const res = await this.client.post(`/agent/clips/${encodeURIComponent(mediaId)}/upload/init`, payload);
    return res.data;
  }

  async uploadChunk(mediaId: string, piece: { token: string; offset: number; body: Buffer }): Promise<any> {
    const res = await this.client.put(`/agent/clips/${encodeURIComponent(mediaId)}/upload`, piece.body, {
      headers: { 'X-Upload-Token': piece.token, 'X-Upload-Offset': String(piece.offset), 'Content-Type': 'application/octet-stream' },
      // A piece may take long on a slow link; how big it may be is the server's own setting
      timeout: 600_000,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
    });
    return res.data;
  }

  async uploadComplete(mediaId: string, payload: { token: string }): Promise<any> {
    const res = await this.client.post(`/agent/clips/${encodeURIComponent(mediaId)}/upload/complete`, {}, { headers: { 'X-Upload-Token': payload.token } });
    return res.data;
  }

  async uploadCancel(mediaId: string, payload: { token: string }): Promise<any> {
    const res = await this.client.post(`/agent/clips/${encodeURIComponent(mediaId)}/upload/cancel`, {}, { headers: { 'X-Upload-Token': payload.token } });
    return res.data;
  }

  async request(params: {
    method: 'POST' | 'PUT' | 'PATCH' | 'GET';
    url: string;
    data?: unknown;
    headers?: Record<string, string>;
    timeoutMs?: number;
  }): Promise<unknown> {
    const res = await this.client.request({
      method: params.method,
      url: params.url,
      data: params.data,
      headers: params.headers,
      timeout: params.timeoutMs ?? 30000,
    });
    return res.data;
  }

  async ping(): Promise<{ online: boolean; latencyMs: number | null }> {
    const start = Date.now();
    try {
      await this.client.get('/health', { timeout: 10000 });
      return { online: true, latencyMs: Date.now() - start };
    } catch {
      return { online: false, latencyMs: null };
    }
  }

  async login(email: string, password: string): Promise<LoginResponse> {
    const res = await this.client.post<LoginResponse>('/auth/login', { email, password });
    return res.data;
  }

  async me(): Promise<any> {
    const res = await this.client.get('/auth/me');
    return res.data;
  }

  /** The editor's own numbers, as the server counts them (05-oversight, section 3.6). */
  async oversightMe(): Promise<any> {
    const res = await this.client.get('/agent/oversight/me');
    return res.data;
  }

  /** What the server has told this person, unread first (03-api, section 7). */
  async notifications(): Promise<any> {
    const res = await this.client.get('/notifications');
    return res.data;
  }

  async notificationRead(id: number): Promise<any> {
    const res = await this.client.post(`/notifications/${id}/read`);
    return res.data;
  }

  async userHeartbeat(payload: { activity?: string }): Promise<any> {
    const res = await this.client.post('/users/heartbeat', payload);
    return res.data;
  }

  /** Says that the person has left, so that the lists of who is online drop them at once (POST /users/offline) */
  async userOffline(): Promise<any> {
    const res = await this.client.post('/users/offline');
    return res.data;
  }

  /** Whether a sign-in is held */
  hasToken(): boolean {
    return Boolean(this.client.defaults.headers.common.Authorization);
  }
}

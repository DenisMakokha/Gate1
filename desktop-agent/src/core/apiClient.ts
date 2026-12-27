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

  async getSdCard(hardwareId: string): Promise<any> {
    const res = await this.client.get('/agent/sd-card', { params: { hardware_id: hardwareId } });
    return res.data;
  }

  async endSession(payload: {
    sessionId: string;
    removal_decision: 'safe' | 'early_confirmed';
    files_copied: number;
    files_pending: number;
  }): Promise<any> {
    const res = await this.client.post(`/session/${encodeURIComponent(payload.sessionId)}/end`, {
      removal_decision: payload.removal_decision,
      files_copied: payload.files_copied,
      files_pending: payload.files_pending,
    });
    return res.data;
  }

  async getEvent(eventId: number): Promise<any> {
    const res = await this.client.get(`/events/${eventId}`);
    return res.data;
  }

  async getActiveEvent(): Promise<any | null> {
    const res = await this.client.get('/events/active');
    // backend returns { event: ... } or { event: null }
    return res.data?.event ?? null;
  }

  async startServerSession(payload: {
    event_id: number;
    sd_card_id: number;
    camera_number: number;
    device_id: string;
    files_detected: number;
    total_size_bytes: number;
  }): Promise<any> {
    const res = await this.client.post('/session/start', payload);
    return res.data;
  }

  async updateSessionProgress(payload: {
    sessionId: string;
    files_copied: number;
    files_pending: number;
  }): Promise<any> {
    const res = await this.client.put(`/session/${encodeURIComponent(payload.sessionId)}/progress`, {
      files_copied: payload.files_copied,
      files_pending: payload.files_pending,
    });
    return res.data;
  }

  async bindSdCard(payload: {
    hardware_id: string;
    fs_uuid?: string;
    camera_number: number;
    sd_label: string;
    capacity_bytes?: number;
  }): Promise<any> {
    const res = await this.client.post('/agent/sd-card/bind', payload);
    return res.data;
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

  setBaseUrl(baseUrl: string) {
    this.baseUrl = baseUrl;
    this.client.defaults.baseURL = baseUrl;
  }

  /**
   * Points the client at a server, believing one authority and no other from then on, or the
   * computer's own authorities when none is given (core/config/certificatePin.ts).
   */
  setServer(baseUrl: string, httpsAgent?: Agent) {
    this.setBaseUrl(baseUrl);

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

  async registerAgent(payload: {
    editor_name: string;
    device_id: string;
    os?: string;
    agent_version?: string;
    group_code?: string;
  }): Promise<any> {
    const res = await this.client.post('/agent/register', payload);
    return res.data;
  }

  async agentHeartbeat(payload: {
    agent_id: string;
    device_id: string;
    status: 'online' | 'offline';
    latency_ms?: number;
    watched_folders?: any[];
    metrics?: {
      clips_copied: number;
      clips_renamed: number;
      clips_backed_up: number;
    };
  }): Promise<any> {
    const res = await this.client.post('/agent/heartbeat', payload);
    return res.data;
  }

  async userHeartbeat(payload: { activity?: string }): Promise<any> {
    const res = await this.client.post('/users/heartbeat', payload);
    return res.data;
  }

  // Backup Drive Binding
  async getBackupDrive(hardwareId: string): Promise<any> {
    const res = await this.client.get('/agent/backup-drive', { params: { hardware_id: hardwareId } });
    return res.data;
  }

  async bindBackupDrive(payload: {
    hardware_id: string;
    fs_uuid?: string;
    label?: string;
    serial_number?: string;
    capacity_bytes?: number;
  }): Promise<any> {
    const res = await this.client.post('/agent/backup-drive/bind', payload);
    return res.data;
  }

  async listBackupDrives(): Promise<any> {
    const res = await this.client.get('/agent/backup-drives');
    return res.data;
  }
}

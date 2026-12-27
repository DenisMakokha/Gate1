// What the server tells a device, in one answer: the meeting in progress and the meeting's
// settings, with a version that changes exactly when what the device is told changes
// (03, section 2). Every heartbeat carries that version; one that differs from the answer the
// device has asks for the answer again.

/** The meeting's settings, as the copy and the clearing read them. */
export type DevicePolicies = {
  clear_card_enabled?: boolean;
  stale_after_seconds?: number;
  upload?: Record<string, unknown>;
  ingest?: { extensions?: string[]; sidecars?: string[] };
};

export type DeviceConfigAnswer = {
  server_time?: string;
  config_version: number;
  device?: { agent_id?: string; device_type?: string; enrollment_state?: string };
  /** Null when no meeting is in progress */
  event: { id: number; code?: string; name?: string; status?: string; closeout_state?: string; timezone?: string } | null;
  policies: DevicePolicies;
  /** The form an editor fills in for a clip (02, section 3): which fields are required, the lists, the name's template */
  tag_form?: unknown;
};

export type DeviceConfigDeps = {
  /** Asks the server; throws when the answer cannot be had. */
  fetch: () => Promise<DeviceConfigAnswer>;
  /** The answer as it was kept when the agent last ran. */
  read: () => unknown;
  /** Keeps an answer for the next start. */
  keep: (answer: DeviceConfigAnswer) => void;
  /** Said when the server could not be asked; what was kept stays in use. */
  onFailure?: (error: unknown) => void;
};

/** Whether what was kept is an answer: it has a version and settings. */
function isAnswer(value: unknown): value is DeviceConfigAnswer {
  if (!value || typeof value !== 'object') return false;
  const answer = value as Partial<DeviceConfigAnswer>;
  return typeof answer.config_version === 'number' && Number.isFinite(answer.config_version) && !!answer.policies && typeof answer.policies === 'object';
}

export class DeviceConfig {
  private answer: DeviceConfigAnswer | null;

  constructor(private deps: DeviceConfigDeps) {
    const kept = deps.read();
    this.answer = isAnswer(kept) ? kept : null;
  }

  /** The last answer the server gave, as it was kept; null before it gave one. */
  get(): DeviceConfigAnswer | null {
    return this.answer;
  }

  /** The meeting's settings; nothing of them before the first answer. */
  policies(): DevicePolicies {
    return this.answer?.policies ?? {};
  }

  /** The meeting in progress, by its number, code and name; null when there is none, or nothing was heard yet. */
  meeting(): { id: number; code: string | null; name: string | null } | null {
    return this.answer?.event ? { id: this.answer.event.id, code: this.answer.event.code ?? null, name: this.answer.event.name ?? null } : null;
  }

  /** Asks the server and keeps the answer; null when the server could not be asked. */
  async refresh(): Promise<DeviceConfigAnswer | null> {
    let answer: DeviceConfigAnswer;

    try {
      answer = await this.deps.fetch();
    } catch (error) {
      this.deps.onFailure?.(error);
      return null;
    }

    if (!isAnswer(answer)) {
      this.deps.onFailure?.(new Error('The server\'s answer is not a device\'s settings.'));
      return null;
    }

    this.answer = answer;
    this.deps.keep(answer);
    return answer;
  }

  /** Whether a version heard of is not the one of the answer kept: the answer is then asked for again. */
  stale(version: unknown): boolean {
    return !this.answer || version !== this.answer.config_version;
  }
}

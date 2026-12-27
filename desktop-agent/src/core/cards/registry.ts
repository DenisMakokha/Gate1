// The server's register of cards as a computer talks to it (docs/upgrade/03-api.md, section 3).

export type Card = {
  id: number;
  label: string;
  card_status: string;
  camera_number: number | null;
  volume_id: string | null;
  capacity_bytes: number | null;
  last_seen_at: string | null;
  last_editor: { id: number; name: string } | null;
  current_event_id: number | null;
};

export type OpenSession = { id: number; session_id: string; state: string; started_at: string | null };

/** What a computer sees of a volume (cards/identity.ts) */
export type Sighting = { volume_id: string; label: string; capacity_bytes: number; free_bytes: number | null; mount: string; filesystem: string };

/** What the server says of a volume: a card it knows, a label it knows on another volume, nothing, or nothing at all */
export type Seen =
  | { status: 'known'; card: Card; open_session: OpenSession | null }
  | { status: 'relink_suggested'; candidate: Card }
  | { status: 'unknown' }
  | { status: 'unanswered'; message: string };

export type Answer =
  | { ok: true; card: Card; changed: boolean }
  | { ok: false; reason: 'label-taken' | 'volume-taken' | 'card-in-use' | 'refused' | 'unreachable'; message: string };

/** The moves of a card a computer sees itself; the rest the server writes */
export type CustodyType = 'received' | 'removed' | 'lost';

/** The calls a computer makes about cards: the client's, or a test's */
export type CardsApi = {
  cardSeen(sighting: Sighting): Promise<any>;
  cardRegister(payload: Record<string, unknown>): Promise<any>;
  cardRelink(cardId: number, payload: Record<string, unknown>): Promise<any>;
  cardCustody(cardId: number, payload: Record<string, unknown>): Promise<any>;
  cardQuarantine(cardId: number, payload: Record<string, unknown>): Promise<any>;
};

type Refusal = { response?: { status?: number; data?: { error?: string; message?: string } }; message?: string };

/** Reads the server's refusal as one of the reasons a computer can act on */
export function refusalOf(error: unknown): Extract<Answer, { ok: false }> {
  const failure = error as Refusal | undefined;
  const status = failure?.response?.status;
  const said = failure?.response?.data?.error;
  const message = failure?.response?.data?.message ?? failure?.message ?? '';

  if (status === 409 && said === 'label_taken') return { ok: false, reason: 'label-taken', message };
  if (status === 409 && said === 'volume_taken') return { ok: false, reason: 'volume-taken', message };
  if (status === 409 && said === 'card_in_use') return { ok: false, reason: 'card-in-use', message };
  if (!status) return { ok: false, reason: 'unreachable', message };

  return { ok: false, reason: 'refused', message };
}

/** Which card a volume is. Nothing is registered by asking. */
export async function seeCard(api: CardsApi, sighting: Sighting): Promise<Seen> {
  try {
    const answer = await api.cardSeen(sighting);

    if (answer?.status === 'known') return { status: 'known', card: answer.card, open_session: answer.open_session ?? null };
    if (answer?.status === 'relink_suggested') return { status: 'relink_suggested', candidate: answer.relink_candidate };
    if (answer?.status === 'unknown') return { status: 'unknown' };
    return { status: 'unanswered', message: 'The server did not say which card this is.' };
  } catch (error) {
    return { status: 'unanswered', message: refusalOf(error).message || 'The server could not be reached.' };
  }
}

/** Names a card the person confirmed. The label is what people say, so it is taken once. */
export async function nameCard(api: CardsApi, { label, cameraNumber, sighting }: { label: string; cameraNumber?: number | null; sighting: Sighting }): Promise<Answer> {
  try {
    const answer = await api.cardRegister({
      label,
      camera_number: cameraNumber ?? null,
      volume_id: sighting.volume_id,
      capacity_bytes: sighting.capacity_bytes,
    });

    return { ok: true, card: answer.card, changed: true };
  } catch (error) {
    return refusalOf(error);
  }
}

/** Joins a label the server knows to the volume it is on now: the card was formatted again. */
export async function relinkCard(api: CardsApi, cardId: number, sighting: Sighting): Promise<Answer> {
  try {
    const answer = await api.cardRelink(cardId, { volume_id: sighting.volume_id, capacity_bytes: sighting.capacity_bytes });

    return { ok: true, card: answer.card, changed: answer.changed !== false };
  } catch (error) {
    return refusalOf(error);
  }
}

/** Says of a card that it came, was taken out, or is gone. True when it was written down. */
export async function sayCustody(api: CardsApi, cardId: number, type: CustodyType, extra: { note?: string; mount?: string } = {}): Promise<boolean> {
  try {
    await api.cardCustody(cardId, { type, ...extra });
    return true;
  } catch {
    return false;
  }
}

export type Quarantined = { ok: true; card: Card } | { ok: false; message: string };

/** A card that cannot be read: said with what was seen, and nothing is copied from it. */
export async function quarantineCard(api: CardsApi, cardId: number, seen: { symptoms: string; error_code?: string; mount?: string }): Promise<Quarantined> {
  try {
    return { ok: true, card: (await api.cardQuarantine(cardId, seen)).card };
  } catch (error) {
    return { ok: false, message: refusalOf(error).message };
  }
}

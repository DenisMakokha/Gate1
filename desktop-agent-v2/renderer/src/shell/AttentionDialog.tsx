import React from 'react';
import { Button, Dialog, InlineNotice } from '@gate1/ui';
import { t } from '../messages';

/** What the main process stopped for (attention:required) */
export type AttentionPayload = { reason: string; data: unknown };

/**
 * A decision the main process waits for. It says what happened in the window's words where it has
 * them, and the reason itself where it has none; the outcome of each button is its name.
 * The work of recording the decision is the main process's (attention:decision).
 */
export function AttentionDialog({ payload, onClose }: { payload: AttentionPayload | null; onClose: () => void }) {
  const api = window.gate1;
  const reason = payload?.reason ?? '';
  const key = `attention.titles.${reason}`;
  const canReinsert = reason === 'SD_REMOVAL_PENDING' && Boolean(api?.sd?.removalDecision);

  const dismiss = async () => {
    try {
      await api?.attention?.dismiss?.();
    } catch {
      // Closed either way: a decision that was not recorded is asked again by the main process
    }
    onClose();
  };

  const decide = async (decision: string) => {
    if (decision === 'reinsert' || decision === 'confirm_early_removal') await api?.sd?.removalDecision({ decision });
    await api?.attention?.decision({ reason, decision });
    onClose();
  };

  return (
    <Dialog
      open={Boolean(payload)}
      title={t(key) !== key ? t(key) : t('attention.title')}
      onClose={() => { void dismiss(); }}
      width="max-w-sm"
      actions={canReinsert ? [
        { label: t('attention.reinsert'), variant: 'primary', onClick: () => { void decide('reinsert'); } },
        { label: t('attention.confirmRemoval'), variant: 'danger', onClick: () => { void decide('confirm_early_removal'); } },
      ] : [
        { label: t('attention.dismiss'), onClick: () => { void dismiss(); } },
        { label: t('attention.acknowledge'), variant: 'primary', onClick: () => { void decide('acknowledged'); } },
      ]}
    >
      <p className="text-caption text-ink-secondary">
        {t('attention.reason')}
        <span className="ml-2 font-mono text-ink">{reason}</span>
      </p>
      {payload?.data != null && (
        <pre className="max-h-40 overflow-auto rounded-control bg-canvas p-3 font-mono text-caption whitespace-pre-wrap text-ink-secondary">{JSON.stringify(payload.data, null, 2)}</pre>
      )}
      {canReinsert && <InlineNotice tone="warning">{t('attention.reinsertNote')}</InlineNotice>}
    </Dialog>
  );
}

import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, ShieldOff } from 'lucide-react';
import { words } from '../../messages';
import protectionWords from '../../messages/protection';
import { protectionService } from '../../services/protection';
import { Button, Dialog, InlineNotice, StatusPill, useToast } from '../../ui';

const say = words(protectionWords);

/**
 * The switch that stops the clearing of cards everywhere (docs/upgrade/06, S-11; 02, `clear_card.enabled`).
 * An administrator sets it here; from then on the server refuses every computer that asks, and the
 * app tells editors an administrator switched it off. The coordinator sees it as it stands.
 */
export default function Clearing({ mayDecide }) {
  const toast = useToast();

  const [enabled, setEnabled] = useState(null);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState('');

  const read = useCallback(async () => {
    try {
      const answer = await protectionService.clearing();

      setEnabled(Boolean(answer?.enabled));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void read();
  }, [read]);

  const save = async () => {
    setSending(true);
    setRefused('');

    try {
      const answer = await protectionService.saveClearing(!enabled);

      setEnabled(Boolean(answer?.enabled));
      toast.show(say(answer?.enabled ? 'clearing.doneOn' : 'clearing.doneOff'));
      setAsking(false);
    } catch (error) {
      setRefused(error?.status != null ? error.message : say('clearing.loadFailed'));
    } finally {
      setSending(false);
    }
  };

  if (failed) {
    return <InlineNotice tone="danger">{say('clearing.loadFailed')}</InlineNotice>;
  }

  if (enabled === null) return null;

  return (
    <section aria-labelledby="clearing-title" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 lg:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <span className="flex min-w-0 flex-col gap-1">
          <span className="flex items-center gap-2">
            <h2 id="clearing-title" className="text-title text-ink">{say('clearing.title')}</h2>
            <StatusPill tone={enabled ? 'success' : 'warning'}>{say(enabled ? 'clearing.on' : 'clearing.off')}</StatusPill>
          </span>
          <span className="max-w-3xl text-caption text-ink-secondary">{say(enabled ? 'clearing.onText' : 'clearing.offText')}</span>
          {!mayDecide && <span className="text-caption text-ink-muted">{say('clearing.notYours')}</span>}
        </span>
        {mayDecide && (
          <Button variant={enabled ? 'secondary' : 'primary'} icon={enabled ? ShieldOff : ShieldCheck} onClick={() => setAsking(true)}>
            {say(enabled ? 'clearing.turnOff' : 'clearing.turnOn')}
          </Button>
        )}
      </div>

      <Dialog
        open={asking}
        title={say(enabled ? 'clearing.confirmOffTitle' : 'clearing.confirmOnTitle')}
        onClose={() => {
          if (sending) return;

          setRefused('');
          setAsking(false);
        }}
        actions={[
          { label: say('cancel'), variant: 'quiet', onClick: () => { setRefused(''); setAsking(false); } },
          { label: say(enabled ? 'clearing.confirmOff' : 'clearing.confirmOn'), variant: enabled ? 'danger' : 'primary', busy: sending, onClick: save },
        ]}
      >
        <p className="text-body text-ink-secondary">{say(enabled ? 'clearing.confirmOffText' : 'clearing.confirmOnText')}</p>
        {refused && <InlineNotice tone="danger">{refused}</InlineNotice>}
      </Dialog>
    </section>
  );
}

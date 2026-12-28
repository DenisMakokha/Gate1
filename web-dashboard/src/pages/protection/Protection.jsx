import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { words } from '../../messages';
import protectionWords from '../../messages/protection';
import { REFRESH_MS, mayDecide, orderOf, protectionService, totalsOf } from '../../services/protection';
import { Banner, Button, InlineNotice, Loading, Skeleton, Tabs, Timestamp, useToast } from '../../ui';
import Clearing from './Clearing';
import { ComputersDialog, Headline, MeetingsTable, PolicyCard, Rule, StepDialog, dayOf } from './parts';
import Removals from './Removals';
import Retention from './Retention';

const TABS = ['cleanup', 'removals', 'retention'];

/** The tabs a person may open: the report of what may be archived is the backup team's too, the masters leaving the server by their hands (03, section 8) */
const tabsFor = (user) => TABS.filter((key) => key === 'retention' || user?.roles?.some((role) => role === 'admin' || role === 'team-lead'));

const say = words(protectionWords);

/**
 * Data protection (docs/upgrade/07-delivery-plan.md, 6.4 and 6.5; 05, section 7): what happens to
 * the footage once a meeting closes, in two parts chosen by a tab: the local cleanup, with the
 * policy an administrator sets, the rule that is not a setting, and every meeting whose clips
 * are on a computer; and the removal requests, where a clip leaves the server only by two
 * administrators' decision. The tab is in the address, so that a note leads to the right part.
 * Each part is read again every ten seconds while it is on screen. Every number is the server's.
 */
export default function Protection() {
  const { user, loading: signingIn } = useAuth();
  const toast = useToast();
  const decide = mayDecide(user);

  const [search, setSearch] = useSearchParams();
  const tabs = tabsFor(user);
  const tab = tabs.includes(search.get('tab')) ? search.get('tab') : tabs[0];
  const mayReadCleanup = tabs.includes('cleanup');
  const [board, setBoard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [saving, setSaving] = useState(false);
  const [policyError, setPolicyError] = useState(null);
  // The step asked for about one meeting, and the dialog's own refusal
  const [computers, setComputers] = useState(null);
  const [hold, setHold] = useState(null);
  const [release, setRelease] = useState(null);
  const [start, onStart] = useState(null);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState('');
  const reading = useRef(false);

  const read = useCallback(async ({ quiet = false } = {}) => {
    if (!mayReadCleanup || reading.current) return;

    reading.current = true;

    try {
      const answer = await protectionService.board();

      setBoard(answer);
      setFailed(false);
      setStale(false);
    } catch {
      if (quiet) setStale(true);
      else setFailed(true);
    } finally {
      reading.current = false;
      setLoading(false);
    }
  }, [mayReadCleanup]);

  useEffect(() => {
    void read();

    const again = () => {
      if (document.visibilityState === 'hidden') return;

      void read({ quiet: true });
    };
    const timer = setInterval(again, REFRESH_MS);

    document.addEventListener('visibilitychange', again);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
    };
  }, [read, tab]);

  const savePolicy = async (draft) => {
    setSaving(true);
    setPolicyError(null);

    try {
      const answer = await protectionService.savePolicy(draft);
      const policy = answer?.settings ?? draft;

      setBoard((standing) => (standing ? { ...standing, policy } : standing));
      toast.show(say('policy.saved'));

      return true;
    } catch (error) {
      // The api client rejects with the server's own words; anything else is a server that was not reached
      setPolicyError(error?.status != null ? error.message : say('loadFailed'));

      return false;
    } finally {
      setSaving(false);
    }
  };

  const act = async (dialog, work, done) => {
    setSending(true);
    setRefused('');

    try {
      const answer = await work();

      // The answer carries the meeting as it stands now: the board takes it at once
      if (answer?.meeting) setBoard((standing) => (standing ? { ...standing, meetings: (standing.meetings ?? []).map((one) => (one.id === answer.meeting.id ? answer.meeting : one)) } : standing));
      toast.show(done);
      dialog(null);
    } catch (error) {
      setRefused(error?.status != null ? error.message : say('loadFailed'));
    } finally {
      setSending(false);
    }
  };

  const shapes = (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <h1 className="text-display text-ink">{say('title')}</h1>
      <Loading>
        <div className="flex flex-col gap-4">
          <Skeleton kind="card" />
          <Skeleton kind="card" />
          <Skeleton kind="card" />
        </div>
      </Loading>
    </div>
  );

  if (signingIn) return shapes;

  const meetings = orderOf(board?.meetings);
  const policy = board?.policy ?? null;
  const step = hold ?? release ?? start;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-display text-ink">{say('title')}</h1>
          <p className="max-w-3xl text-body text-ink-secondary">{say('lead')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tab === 'cleanup' && board && (
            <span className="text-caption text-ink-secondary">
              {say('updated')}
              {' '}
              <Timestamp value={board.updated_at} live />
            </span>
          )}
          {tab === 'cleanup' && <Button variant="quiet" icon={RefreshCw} onClick={() => { void read({ quiet: true }); }}>{say('refresh')}</Button>}
        </div>
      </header>

      {tabs.length > 1 && (
        <Tabs
          id="protection"
          tabs={tabs.map((key) => ({ key, label: say(`tabs.${key}`) }))}
          value={tab}
          aria-label={say('tabs.label')}
          onChange={(key) => setSearch(key === 'cleanup' ? {} : { tab: key }, { replace: true })}
        />
      )}

      {tab === 'removals' && (
        <div id="protection-removals-panel" role="tabpanel" aria-labelledby="protection-removals">
          <Removals mayDecide={decide} clip={search.get('clip')} />
        </div>
      )}

      {tab === 'retention' && (
        <div id="protection-retention-panel" role="tabpanel" aria-labelledby="protection-retention">
          <Retention mayDecide={decide} />
        </div>
      )}

      {tab === 'cleanup' && (
        <div id="protection-cleanup-panel" role="tabpanel" aria-labelledby="protection-cleanup" className="flex flex-col gap-6">
          <Rule />
          <Clearing mayDecide={decide} />

          {loading && shapes.props.children[1]}

          {failed && !board && (
            <Banner tone="danger" title={say('loadFailed')} action={<Button onClick={() => { void read(); }}>{say('retry')}</Button>} />
          )}

          {stale && board && <InlineNotice tone="warning">{say('refreshFailed')}</InlineNotice>}

          {board && (
            <>
              <PolicyCard policy={policy} mayDecide={decide} busy={saving} onSave={savePolicy} error={policyError} />
              <Headline totals={totalsOf(board)} />
              <MeetingsTable
                meetings={meetings}
                mayDecide={decide}
                onComputers={setComputers}
                onHold={setHold}
                onRelease={setRelease}
                onStart={onStart}
              />
            </>
          )}
        </div>
      )}

      <ComputersDialog meeting={computers} onClose={() => setComputers(null)} />

      <StepDialog
        open={Boolean(step)}
        title={step ? say(`${hold ? 'holdDialog' : release ? 'releaseDialog' : 'startDialog'}.title`, { name: step.name }) : ''}
        lead={step ? (hold ? say('holdDialog.lead') : release ? say('releaseDialog.lead') : say('startDialog.lead', { day: dayOf(step.trash_from), days: step.purge_after_days })) : ''}
        reason={Boolean(hold)}
        sending={sending}
        refused={refused}
        sendLabel={hold ? say('holdDialog.send') : release ? say('releaseDialog.send') : say('startDialog.send')}
        onSend={(reason) => (
          hold ? act(setHold, () => protectionService.hold(hold.id, reason), say('done.held', { name: hold.name }))
            : release ? act(setRelease, () => protectionService.release(release.id), say('done.released', { name: release.name }))
              : act(onStart, () => protectionService.start(start.id), say('done.started', { name: start.name }))
        )}
        onCancel={() => {
          if (sending) return;

          setRefused('');
          setHold(null);
          setRelease(null);
          onStart(null);
        }}
      />
    </div>
  );
}

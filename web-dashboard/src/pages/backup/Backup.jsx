import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, Download, Plus, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { words } from '../../messages';
import backupWords from '../../messages/backup';
import { REFRESH_MS, backupService, mayDecide, sizeOf, usableDisks } from '../../services/backup';
import { Banner, Button, Dialog, EmptyState, Field, InlineNotice, Loading, RadioGroup, Skeleton, TextArea, Timestamp, formatCount, useToast } from '../../ui';
import { ClipsDialog, DecisionDialog, DiskForm, DisksTable, EditorsTable, Headline, RoundsSheet, RunsTable, SettingsCard, SkipDialog } from './parts';

const say = words(backupWords);

/**
 * The backup team's dashboard (docs/upgrade/05-oversight.md, section 7; 07, 6.3): the second copy
 * of every renamed clip, made at each editor's desk on the team's disks. Where the team stands,
 * the rounds of the day as a worksheet, which disk to bring to which editor and where each one
 * reached, the disks themselves, what went on, and the team's numbers. Read again every ten
 * seconds while it is on screen; the time it was true is shown. Every number is the server's.
 */
export default function Backup() {
  const { activeEvent, user, loading: signingIn } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const eventId = activeEvent?.id ?? null;
  const decide = mayDecide(user);

  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(null);
  const [exporting, setExporting] = useState(false);
  // What the server says when it refuses a step, in its own key
  const [refused, setRefused] = useState('');
  // A disk being registered: the form, then the code to write on it
  const [registering, setRegistering] = useState(false);
  const [code, setCode] = useState(null);
  const [editing, setEditing] = useState(null);
  const [lost, setLost] = useState(null);
  const [lostNote, setLostNote] = useState('');
  const [found, setFound] = useState(null);
  const [retiring, setRetiring] = useState(null);
  // An editor skipped this round; an editor's clips opened
  const [skipping, setSkipping] = useState(null);
  const [skipReason, setSkipReason] = useState('');
  const [clipsOf, setClipsOf] = useState(null);
  const [clipStatus, setClipStatus] = useState('not_yet');
  const [clips, setClips] = useState([]);
  const [clipsLoading, setClipsLoading] = useState(false);
  const [clipsFailed, setClipsFailed] = useState(false);
  // An editor whose disk to bring is being chosen, and the one chosen in the dialog
  const [choosing, setChoosing] = useState(null);
  const [chosen, setChosen] = useState(null);
  const reading = useRef(false);

  const read = useCallback(async ({ quiet = false } = {}) => {
    if (eventId == null || reading.current) return;

    reading.current = true;

    try {
      setReport(await backupService.report(eventId));
      setFailed(false);
      setStale(false);
    } catch {
      if (quiet) setStale(true);
      else setFailed(true);
    } finally {
      reading.current = false;
      setLoading(false);
    }
  }, [eventId]);

  // Read at once, then again every ten seconds while the page is on screen; a tab in the background asks nothing
  useEffect(() => {
    if (eventId == null) {
      setLoading(false);

      return undefined;
    }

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
  }, [read, eventId]);

  const refusal = (error) => {
    const key = `refused.${error?.error}`;

    return say(key) === key ? (error?.message ?? say('refused.disk_not_now')) : say(key);
  };

  /**
   * One step: the report is read again as it stands after it. A step asked for in a dialog says
   * its refusal inside the dialog, where the person is; one asked for on the page says it as a toast.
   */
  const act = async (name, work, done, { inDialog = true } = {}) => {
    setBusy(name);
    setRefused('');

    try {
      const answer = await work();

      await read({ quiet: true });
      setFailed(false);
      const said = done ? done(answer) : null;

      if (said) toast.show(said, { tone: 'success' });

      return true;
    } catch (error) {
      setRefused(refusal(error));
      if (!inDialog) toast.show(refusal(error), { tone: 'warning' });

      return false;
    } finally {
      setBusy(null);
    }
  };

  const register = async (facts) => {
    let made = null;
    const ok = await act('register', () => backupService.register(facts), (answer) => { made = answer; return null; });

    if (ok && made) setCode({ label: made.disk.label, code: made.code });

    return ok;
  };

  const saveDisk = async (facts) => {
    const { capacity_tb, ...kept } = facts;
    const ok = await act('edit', () => backupService.update(editing.id, kept), () => say('saved', { label: kept.label }));

    if (ok) setEditing(null);
  };

  const markLost = async () => {
    const ok = await act('lost', () => backupService.lost(lost.id, lostNote.trim()), () => say('lostDone', { label: lost.label }));

    if (ok) {
      setLost(null);
      setLostNote('');
    }
  };

  const markFound = async () => {
    const ok = await act('found', () => backupService.found(found.id), () => say('foundDone', { label: found.label }));

    if (ok) setFound(null);
  };

  const retire = async () => {
    const ok = await act('retire', () => backupService.retire(retiring.id), () => say('retireDone', { label: retiring.label }));

    if (ok) setRetiring(null);
  };

  const assign = async () => {
    const row = choosing;
    const diskId = chosen;
    const ok = await act(`assign:${row.user_id}`, () => backupService.assign(diskId, row.user_id), (answer) => {
      const disk = answer?.disk ?? report?.disks.find((one) => one.id === diskId);

      return disk ? say('assigned', { disk: disk.label, name: row.name }) : say('saved', { label: '' });
    });

    if (ok) setChoosing(null);
  };

  const skip = async () => {
    const ok = await act('skip', () => backupService.skip(eventId, skipping.round.at, skipping.line.user_id, skipReason.trim()), () => say('skipped', { name: skipping.line.name }));

    if (ok) {
      setSkipping(null);
      setSkipReason('');
    }
  };

  const saveSettings = async (settings) => {
    await act('settings', () => backupService.saveSettings(eventId, settings), () => say('settingsSaved'), { inDialog: false });
  };

  // The editor's clips, read when the dialog opens and when the other list is asked for
  useEffect(() => {
    if (!clipsOf) return undefined;
    let live = true;

    setClips([]);
    setClipsLoading(true);
    setClipsFailed(false);
    backupService.clips(clipsOf.user_id, clipStatus)
      .then((answer) => { if (live) setClips(answer.clips ?? []); })
      .catch(() => { if (live) setClipsFailed(true); })
      .finally(() => { if (live) setClipsLoading(false); });

    return () => { live = false; };
  }, [clipsOf, clipStatus]);

  const exportRecord = async () => {
    setExporting(true);

    try {
      await backupService.exportCsv(eventId, report?.event?.code);
      toast.show(say('exported'), { tone: 'success' });
    } catch {
      toast.show(say('loadFailed'), { tone: 'warning' });
    } finally {
      setExporting(false);
    }
  };

  // The shapes of what comes, while the sign-in itself is still being read
  const shapes = (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <h1 className="text-display text-ink">{say('title')}</h1>
      <Loading>
        <div className="flex flex-col gap-4">
          <Skeleton kind="card" />
          <Skeleton kind="card" className="h-40" />
          <Skeleton kind="card" className="h-64" />
        </div>
      </Loading>
    </div>
  );

  if (signingIn) return shapes;

  if (eventId == null) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <EmptyState icon={CalendarClock} title={say('noMeeting')} action={<Button variant="primary" onClick={() => navigate('/events')}>{say('openEvents')}</Button>} />
      </div>
    );
  }

  const team = report?.team;

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-display text-ink">{say('title')}</h1>
          <p className="text-body text-ink-secondary">{say('lead')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {report && (
            <span className="text-caption text-ink-secondary">
              {say('updated')}
              {' '}
              <Timestamp value={report.updated_at} live />
            </span>
          )}
          <Button variant="quiet" icon={RefreshCw} onClick={() => read({ quiet: true })}>{say('refresh')}</Button>
          {report && <Button variant="secondary" icon={Download} busy={exporting} busyLabel={say('exporting')} onClick={exportRecord}>{say('export')}</Button>}
        </div>
      </header>

      {loading && shapes.props.children[1]}

      {failed && !report && (
        <Banner tone="danger" title={say('loadFailed')} action={<Button onClick={() => read()}>{say('retry')}</Button>} />
      )}

      {stale && report && <InlineNotice tone="warning">{say('refreshFailed')}</InlineNotice>}

      {report && (
        <div className="flex flex-col gap-6" aria-busy={busy !== null || undefined}>
          <Headline report={report} />

          <RoundsSheet
            rounds={report.rounds}
            maySkip={user?.roles?.some((role) => ['admin', 'backup-lead', 'backup'].includes(role))}
            busy={busy !== null}
            onSkip={(line, round) => { setSkipReason(''); setSkipping({ line, round }); }}
          />

          <EditorsTable
            rows={report.editors}
            disks={report.disks}
            mayDecide={decide}
            busy={busy !== null}
            onChoose={(row) => { setChosen(null); setChoosing(row); }}
            onClips={(row) => { setClipStatus('not_yet'); setClipsOf(row); }}
            onSkip={(line, round) => { setSkipReason(''); setSkipping({ line, round }); }}
          />

          <DisksTable
            disks={report.disks}
            mayDecide={decide}
            busy={busy !== null}
            action={decide ? <Button variant="primary" icon={Plus} onClick={() => { setCode(null); setRegistering(true); }}>{say('register')}</Button> : undefined}
            onEdit={setEditing}
            onLost={(disk) => { setLostNote(''); setLost(disk); }}
            onFound={setFound}
            onRetire={setRetiring}
          />

          <RunsTable runs={report.runs} />

          <SettingsCard settings={report.settings} mayDecide={decide} busy={busy === 'settings'} onSave={saveSettings} />
        </div>
      )}

      <Dialog open={registering} title={code ? say('codeTitle', { label: code.label }) : say('registerTitle')} onClose={code ? undefined : () => setRegistering(false)}>
        {code
          ? (
            <div className="flex flex-col gap-3">
              <p className="text-body text-ink-secondary">{say('codeLead')}</p>
              <p className="text-label text-ink-secondary">{say('code')}</p>
              <p className="font-mono text-display tracking-[0.3em] text-ink" aria-label={say('code')}>{code.code}</p>
              <div className="flex justify-end">
                <Button variant="primary" onClick={() => setRegistering(false)}>{say('codeDone')}</Button>
              </div>
            </div>
          )
          : <DiskForm sending={busy === 'register'} refused={refused} sendLabel={say('registerSend')} onSend={register} onCancel={() => setRegistering(false)} />}
      </Dialog>

      <Dialog open={Boolean(editing)} title={editing ? say('editTitle', { label: editing.label }) : ''} onClose={busy ? undefined : () => setEditing(null)} width="max-w-2xl">
        {editing && <DiskForm initial={{ label: editing.label, purpose: editing.purpose, capacity_tb: editing.capacity_bytes ? String(Math.round((editing.capacity_bytes / 1024 ** 4) * 10) / 10) : '', location: editing.location ?? '', custodian: editing.custodian ?? '', note: editing.note ?? '' }} sending={busy === 'edit'} refused={refused} sendLabel={say('save')} onSend={saveDisk} onCancel={() => setEditing(null)} />}
      </Dialog>

      <DecisionDialog
        open={Boolean(lost)}
        title={lost ? say('lostTitle', { label: lost.label }) : ''}
        lead={say('lostLead')}
        refused={refused}
        actions={[
          { label: say('cancel'), variant: 'quiet', onClick: () => setLost(null) },
          { label: say('lostSend'), variant: 'danger', busy: busy === 'lost', onClick: markLost },
        ]}
      >
        <Field id="backup-lost-note" label={say('lostNote')}>
          {(input) => <TextArea {...input} rows={2} value={lostNote} placeholder={say('lostNotePlaceholder')} onChange={(e) => setLostNote(e.target.value)} />}
        </Field>
      </DecisionDialog>

      <DecisionDialog
        open={Boolean(found)}
        title={found ? say('foundTitle', { label: found.label }) : ''}
        lead={say('foundLead')}
        refused={refused}
        actions={[
          { label: say('cancel'), variant: 'quiet', onClick: () => setFound(null) },
          { label: say('foundSend'), variant: 'primary', busy: busy === 'found', onClick: markFound },
        ]}
      />

      <DecisionDialog
        open={Boolean(retiring)}
        title={retiring ? say('retireTitle', { label: retiring.label }) : ''}
        lead={say('retireLead')}
        refused={refused}
        actions={[
          { label: say('cancel'), variant: 'quiet', onClick: () => setRetiring(null) },
          { label: say('retireSend'), variant: 'danger', busy: busy === 'retire', onClick: retire },
        ]}
      />

      <Dialog open={Boolean(choosing)} title={choosing ? say('chooseTitle', { name: choosing.name }) : ''} onClose={busy ? undefined : () => setChoosing(null)}>
        {choosing && (
          <div className="flex flex-col gap-4">
            <p className="text-body text-ink-secondary">{say('chooseLead')}</p>
            {refused && <InlineNotice tone="danger">{refused}</InlineNotice>}
            <RadioGroup
              label={say('chooseLabel')}
              name="backup-disk-to-bring"
              value={chosen == null ? '' : String(chosen)}
              onChange={(value) => setChosen(Number(value))}
              options={usableDisks(report?.disks).map((disk) => ({
                value: String(disk.id),
                label: (
                  <span className="flex flex-col">
                    <span className="font-semibold text-ink">
                      {disk.label}
                      {choosing.current_disk?.id === disk.id && <span className="ml-2 text-caption font-normal text-primary">{say('current')}</span>}
                    </span>
                    <span className="text-caption text-ink-secondary">
                      {say('onIt', { clips: formatCount(disk.clips), size: sizeOf(disk.bytes) })}
                      {disk.free_bytes != null && ` · ${say('free', { size: sizeOf(disk.free_bytes) })}`}
                    </span>
                  </span>
                ),
              }))}
            />
            <div className="flex justify-end gap-2">
              <Button variant="quiet" onClick={() => setChoosing(null)}>{say('cancel')}</Button>
              <Button variant="primary" busy={busy === `assign:${choosing.user_id}`} disabled={chosen == null || busy !== null} onClick={assign}>{say('bringThis')}</Button>
            </div>
          </div>
        )}
      </Dialog>

      <SkipDialog line={skipping?.line ?? null} reason={skipReason} sending={busy === 'skip'} refused={refused} onReason={setSkipReason} onSend={skip} onClose={() => setSkipping(null)} />

      <ClipsDialog
        row={clipsOf}
        status={clipStatus}
        clips={clips}
        loading={clipsLoading}
        failed={clipsFailed}
        onStatus={setClipStatus}
        onClose={() => setClipsOf(null)}
      />
    </div>
  );
}

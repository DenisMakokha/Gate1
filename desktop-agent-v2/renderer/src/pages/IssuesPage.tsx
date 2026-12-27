import React, { useEffect, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { Button, EmptyState, Field, InlineNotice, StatusPill, TextArea, TextInput, Timestamp, cx } from '@gate1/ui';
import { t } from '../messages';

/** An issue as the main process keeps it (core/issueEngine.ts) */
type Issue = {
  id: string;
  createdAtIso: string;
  severity: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  data?: { clipName?: string; clipPath?: string; notes?: string; [key: string]: unknown } | null;
  acknowledged: boolean;
  acknowledgedAtIso?: string;
};

/** What a person can say is wrong with a clip; the words are the window's */
const KINDS = ['VIDEO_CORRUPT', 'AUDIO_MISSING', 'FOCUS_EXPOSURE', 'SHAKY', 'WRONG_CLIP', 'OTHER'];

const toneOf = (severity: Issue['severity']) => (severity === 'error' ? 'danger' : severity === 'warning' ? 'warning' : 'neutral');
/** Whether an issue is one a person reported, and so has a kind among the five and "something else" */
const isReport = (issue: Issue) => KINDS.includes(issue.code);

/**
 * Issues (docs/upgrade/04-editor-agent.md, section 10; 08, section 8.2): what a person found wrong
 * with a clip, and what Gate 1 found while copying, each until someone has looked at it. The work
 * of keeping them is the main process's (core/issueEngine.ts); this reports, lists and marks as
 * reviewed.
 */
export function IssuesPage({ uiState }: { uiState?: any }) {
  const api = window.gate1!;
  const bridge = api.issues;
  const [issues, setIssues] = useState<Issue[]>([]);
  const [couldNotRead, setCouldNotRead] = useState(false);
  const [clipName, setClipName] = useState('');
  const [kind, setKind] = useState('');
  const [notes, setNotes] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notReviewed, setNotReviewed] = useState<string | null>(null);

  // The clip that is open, when the main process says of one: the report starts from it
  const context = uiState?.context ?? null;
  const openClip = context?.issuePrompt?.clipName || context?.currentClip || '';
  const openClipPath = context?.issuePrompt?.clipPath || context?.currentClipPath || '';

  useEffect(() => {
    if (!clipName) setClipName(openClip);
  }, [openClip, clipName]);

  const read = async () => {
    if (!bridge) return;

    try {
      setIssues(await bridge.list());
      setCouldNotRead(false);
    } catch {
      setCouldNotRead(true);
    }
  };

  useEffect(() => {
    void read();
    const unsub = bridge?.onUpdated((list: Issue[]) => setIssues(list));

    return () => { unsub?.(); };
  }, [bridge]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(null);

    if (!kind) {
      setProblem(t('issues.report.kindRequired'));

      return;
    }
    if (kind === 'OTHER' && !notes.trim()) {
      setProblem(t('issues.report.notesRequired'));

      return;
    }

    setSending(true);

    try {
      const label = t(`issues.report.kinds.${kind}`);
      const clip = clipName.trim();

      await bridge!.report!({
        severity: 'warning',
        code: kind,
        message: [label, clip ? `[Clip: ${clip}]` : '', notes.trim() ? `— ${notes.trim()}` : ''].filter(Boolean).join(' '),
        data: { clipName: clip || undefined, clipPath: openClipPath || undefined, notes: notes.trim() || undefined },
      });
      await api.ui?.toast?.({ kind: 'success', title: t('issues.report.sent') });
      setClipName('');
      setKind('');
      setNotes('');
      await read();
    } catch {
      await api.ui?.toast?.({ kind: 'error', title: t('issues.report.notSent') });
    } finally {
      setSending(false);
    }
  };

  const review = async (issue: Issue) => {
    setNotReviewed(null);

    try {
      if (await bridge!.ack({ id: issue.id })) await read();
      else setNotReviewed(issue.id);
    } catch {
      setNotReviewed(issue.id);
    }
  };

  const open = issues.filter((issue) => !issue.acknowledged);
  const reviewed = issues.filter((issue) => issue.acknowledged);
  const canReport = Boolean(bridge?.report);

  return (
    <div className="flex flex-col gap-4 p-4">
      <header className="flex flex-col gap-0.5">
        <h1 className="text-title text-ink">{t('issues.title')}</h1>
        <p className="text-caption text-ink-secondary">{t('issues.intro')}</p>
      </header>

      {couldNotRead && <InlineNotice role="alert" tone="danger">{t('issues.couldNotRead')}</InlineNotice>}

      {canReport ? (
        <form onSubmit={(event) => { void submit(event); }} noValidate aria-busy={sending} className="flex flex-col gap-3 rounded-control border border-line bg-surface p-4">
          <h2 className="text-body font-semibold text-ink">{t('issues.report.title')}</h2>

          <Field id="issue-clip" label={t('issues.report.clip')} help={clipName && clipName === openClip ? t('issues.report.detected') : t('issues.report.clipHelp')}>
            {(input) => <TextInput {...input} value={clipName} onChange={(event) => setClipName(event.target.value)} placeholder="A001_C003_0101AB" autoComplete="off" spellCheck={false} />}
          </Field>

          <Field id="issue-kind" label={t('issues.report.kind')} error={problem === t('issues.report.kindRequired') ? problem : undefined} forceError={problem === t('issues.report.kindRequired')}>
            {() => (
              <div className="grid grid-cols-2 gap-2">
                {KINDS.map((code) => (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={kind === code}
                    className={cx(
                      'min-h-10 rounded-control border px-3 py-2 text-left text-caption transition-colors duration-press motion-reduce:transition-none',
                      kind === code ? 'border-primary bg-primary-soft font-semibold text-primary' : 'border-line-strong bg-surface text-ink hover:bg-canvas',
                    )}
                    onClick={() => { setKind(code); setProblem(null); }}
                  >
                    {t(`issues.report.kinds.${code}`)}
                  </button>
                ))}
              </div>
            )}
          </Field>

          <Field id="issue-notes" label={t('issues.report.notes')} help={problem ? undefined : kind === 'OTHER' ? t('issues.report.notesRequired') : t('issues.report.notesHelp')} error={problem === t('issues.report.notesRequired') ? problem : undefined} forceError={problem === t('issues.report.notesRequired')}>
            {(input) => <TextArea {...input} rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} />}
          </Field>

          <div><Button type="submit" variant="primary" busy={sending} busyLabel={t('issues.report.sending')}>{t('issues.report.submit')}</Button></div>
        </form>
      ) : null}

      <section className="flex flex-col gap-3 rounded-control border border-line bg-surface p-4" aria-live="polite">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-body font-semibold text-ink">{t('issues.list.title')}</h2>
          <span className="text-caption text-ink-secondary">{open.length ? t('issues.list.open', { n: open.length }) : null}</span>
        </div>

        {notReviewed && <InlineNotice role="alert" tone="warning">{t('issues.list.reviewFailed')}</InlineNotice>}

        {issues.length === 0 ? (
          <EmptyState icon={ClipboardList} title={t('issues.empty.title')}>
            {t('issues.empty.text')}
          </EmptyState>
        ) : (
          <ul className="flex flex-col gap-3">
            {open.map((issue) => <IssueRow key={issue.id} issue={issue} onReview={() => { void review(issue); }} />)}
            {reviewed.map((issue) => <IssueRow key={issue.id} issue={issue} />)}
          </ul>
        )}

        <div><Button size="sm" variant="quiet" onClick={() => { void read(); }}>{t('issues.list.refresh')}</Button></div>
      </section>
    </div>
  );
}

/** One issue: what and where, when, and the way to say it has been looked at */
function IssueRow({ issue, onReview }: { issue: Issue; onReview?: () => void }) {
  const clip = issue.data?.clipName;
  const found = !isReport(issue);

  return (
    <li className={cx('flex flex-col gap-2 rounded-control border p-3', issue.acknowledged ? 'border-line bg-canvas' : 'border-line-strong bg-surface')}>
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill tone={toneOf(issue.severity)}>{found ? issue.code : t(`issues.report.kinds.${issue.code}`)}</StatusPill>
        {found && <span className="text-caption text-ink-secondary">{t('issues.byAgent')}</span>}
        {clip && <span className="truncate font-mono text-caption text-ink">{clip}</span>}
        <Timestamp value={issue.createdAtIso} live={!issue.acknowledged} className="ml-auto" />
      </div>
      {/* A report's message repeats its kind and clip, which are already on the row: its notes are what it adds */}
      {found && <p className="break-words text-caption text-ink">{issue.message}</p>}
      {issue.data?.notes && <p className="text-caption text-ink-secondary italic">“{issue.data.notes}”</p>}
      <div>
        {issue.acknowledged
          ? <span className="text-caption text-success">{t('issues.list.reviewed', { time: new Date(issue.acknowledgedAtIso ?? issue.createdAtIso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) })}</span>
          : <Button size="sm" variant="secondary" onClick={onReview}>{t('issues.list.markReviewed')}</Button>}
      </div>
    </li>
  );
}

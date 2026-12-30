import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { clipFileService, issueService } from '../../services/api';
import { broadcastService } from '../../services/broadcast';
import { Button, Dialog, Field, InlineNotice, Select, StatusPill, TextArea, absoluteTime, formatBytes, relativeTime, useToast } from '../../ui';
import { Fact } from '../Fact';
import { severityTone, standingTone } from '../issues/shared';
import search from '../../messages/search';
import { ClipPlayer } from '../players/ClipPlayer';
import { namingOf } from './cells';
import { flagRefusal, refusalOf, say, wordOf } from './shared';

const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const options = (words) => Object.entries(words).map(([value, label]) => ({ value, label }));

/** The clip's own words for a standing, as a pill */
const Standing = ({ issue }) => <StatusPill tone={standingTone(issue.status)}>{wordOf(`standing.${issue.status}`, issue.status)}</StatusPill>;

/**
 * One clip opened from Search and playback (08, section 11): the clip to watch, whose it is and
 * where it stands, the issues open on it, and what to do: report an issue, flag it for Broadcast,
 * copy the link to the preview, take it out. The server decides what may be watched and taken; its
 * own words are shown when it refuses. The page it replaces had a player and a download that
 * answered a path on the server's disk as a link, and no way to report an issue.
 *
 * @param {{ clip: object | null, mayDownload?: boolean, onClip: (clip: object) => void, onClose: () => void }} props
 */
export function ClipDialog({ clip, mayDownload = false, onClip, onClose }) {
  const toast = useToast();
  const navigate = useNavigate();
  // The dialog is keyed by its clip (see Search and the library), so each clip starts with its own state: a reset in an
  // effect would land after the first render and could wipe a step taken in between
  const [form, setForm] = useState(null);
  const [report, setReport] = useState({ type: 'no_audio', severity: 'medium', description: '' });
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const [source, setSource] = useState(null);

  const sendReport = async () => {
    setBusy(true);
    setRefusal(null);

    try {
      const made = await issueService.report(clip.media_id, report);

      onClip({ ...clip, issues: { open: clip.issues.open + 1, list: [made.issue, ...clip.issues.list] } });
      setForm(null);
      toast.show(say('clip.reported', { code: made.issue_id }));
    } catch (caught) {
      setRefusal(say('clip.reportRefused', { said: refusalOf(caught, say('loadFailed')) }));
    } finally {
      setBusy(false);
    }
  };

  const flag = async () => {
    setBusy(true);
    setRefusal(null);

    try {
      await (clip.flagged ? broadcastService.unflag(clip.media_id) : broadcastService.flag(clip.media_id));
      onClip({ ...clip, flagged: !clip.flagged });
      toast.show(clip.flagged ? say('clip.unflagged') : say('clip.flagged'));
    } catch (caught) {
      setRefusal(flagRefusal(caught));
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(source.url);
      toast.show(say('clip.linkCopied'));
    } catch {
      toast.show(say('clip.linkFailed'), { tone: 'warning' });
    }
  };

  const download = async () => {
    setBusy(true);
    setRefusal(null);

    try {
      const given = await clipFileService.downloadUrl(clip.media_id);
      // The browser takes the file the server signed a link to; the link and the taking-out are the server's record
      const link = document.createElement('a');

      link.href = given.url;
      link.download = given.filename;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      link.remove();
      toast.show(say('clip.downloadStarted', { file: given.filename }));
    } catch (caught) {
      setRefusal(say('clip.downloadRefused', { said: refusalOf(caught, say('loadFailed')) }));
    } finally {
      setBusy(false);
    }
  };

  const actions = form === 'report'
    ? [
      { label: say('clip.back'), variant: 'quiet', disabled: busy, onClick: () => { setForm(null); setRefusal(null); } },
      { label: say('clip.doReport'), variant: 'primary', busy, onClick: sendReport },
    ]
    : [
      { label: say('clip.report'), variant: 'secondary', disabled: busy, onClick: () => setForm('report') },
      { label: say(clip?.flagged ? 'clip.unflag' : 'clip.flag'), variant: 'secondary', busy, onClick: flag },
      ...(source?.available ? [{ label: say('clip.copyLink'), variant: 'quiet', onClick: copyLink }] : []),
      ...(mayDownload && clip?.on_server && !clip.removed ? [{ label: say('clip.download'), variant: 'primary', busy, onClick: download }] : []),
    ];

  const person = clip?.person;

  return (
    <Dialog open={Boolean(clip)} onClose={onClose} width="max-w-3xl" title={clip?.file ?? ''} actions={clip ? actions : []}>
      {clip && (
        <div className="flex flex-col gap-4">
          <ClipPlayer mediaId={clip.media_id} reason={clip.issues.open > 0 ? 'issue_review' : 'search'} onSource={setSource} />

          {form === null && (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
                <Fact label={say('clip.code')}>{clip.media_id}{clip.clip_tag ? ` · ${clip.clip_tag}` : ''}</Fact>
                <Fact label={say('clip.camera')}>{[clip.camera_number, clip.card].filter((one) => one != null && one !== '').join(' · ') || '—'}</Fact>
                <Fact label={say('clip.editor')}>{clip.editor?.name ?? '—'}{clip.group ? ` · ${clip.group.group_code}` : ''}</Fact>
                {clip.meeting && <Fact label={say('clip.meeting')}>{clip.meeting.name}</Fact>}
                <Fact label={say('clip.broughtIn')}><span title={absoluteTime(clip.brought_in)}>{relativeTime(clip.brought_in)}</span></Fact>
                {clip.size_bytes != null && <Fact label={say('clip.size')}>{formatBytes(clip.size_bytes)}</Fact>}

                {person ? (
                  <>
                    <Fact label={say('clip.person')}>
                      <span className="block">{person.full_name || '—'}</span>
                      <span className="block text-caption text-ink-secondary">{[person.age != null ? say('clip.age', { count: person.age }) : null, person.condition, person.region].filter(Boolean).join(' · ') || '—'}</span>
                    </Fact>
                    {person.consent === 'no' && <Fact label={say('columns.standing')}><span className="text-warning">{say('clip.consentNo')}</span></Fact>}
                  </>
                ) : <Fact label={say('clip.person')}>{say('results.person')}</Fact>}

                <Fact label={say('columns.standing')}>
                  <span className="flex flex-wrap gap-2">
                    <StatusPill tone={namingOf(clip) === 'named' ? 'success' : 'neutral'}>{say(`clip.naming.${namingOf(clip)}`)}</StatusPill>
                    {clip.removed
                      ? <StatusPill tone="danger">{say('clip.removed')}</StatusPill>
                      : <StatusPill tone={clip.on_server ? 'success' : 'neutral'}>{say(clip.on_server ? 'clip.onServer' : 'clip.notOnServer')}</StatusPill>}
                    {clip.on_server && <StatusPill tone={clip.backed_up ? 'success' : 'neutral'}>{say(clip.backed_up ? 'clip.onDisk' : 'clip.notOnDisk')}</StatusPill>}
                    {clip.flagged && <StatusPill tone="warning">{say('standingPill.flagged')}</StatusPill>}
                  </span>
                </Fact>
              </dl>

              <section aria-label={say('clip.issues')} className="flex flex-col gap-2 rounded-control border border-line bg-canvas p-3">
                <h3 className="text-label text-ink">{say('clip.issues')}</h3>
                {clip.issues.list.length === 0 && <p className="text-body text-ink-secondary">{say('clip.issuesNone')}</p>}
                {clip.issues.list.map((issue) => (
                  <div key={issue.issue_id} className="flex flex-wrap items-center gap-2 text-body">
                    <span className="font-medium text-ink">{wordOf(`types.${issue.type}`, issue.type)}</span>
                    <StatusPill tone={severityTone(issue.severity)}>{wordOf(`severity.${issue.severity}`, issue.severity)}</StatusPill>
                    <Standing issue={issue} />
                    {issue.description && <span className="min-w-0 break-words text-body text-ink-secondary">{issue.description}</span>}
                    <span className="text-caption text-ink-secondary">{say('clip.reportedBy', { name: issue.reported_by?.name ?? '—', when: relativeTime(issue.reported_at) })}</span>
                  </div>
                ))}
                {clip.issues.open > 0 && <div><Button variant="quiet" size="sm" onClick={() => navigate(`/issues?issue=${encodeURIComponent(clip.issues.list[0].issue_id)}`)}>{say('clip.openIssues')}</Button></div>}
              </section>
            </>
          )}

          {form === 'report' && (
            <div className="flex flex-col gap-3">
              <p className="text-body text-ink-secondary">{say('clip.reportTitle')}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field id="clip-report-type" label={say('clip.typeLabel')}>
                  {(input) => <Select {...input} value={report.type} options={options(search.types)} onChange={(e) => setReport({ ...report, type: e.target.value })} />}
                </Field>
                <Field id="clip-report-severity" label={say('clip.severityLabel')}>
                  {(input) => <Select {...input} value={report.severity} options={SEVERITIES.map((one) => ({ value: one, label: search.severity[one] }))} onChange={(e) => setReport({ ...report, severity: e.target.value })} />}
                </Field>
              </div>
              <Field id="clip-report-said" label={say('clip.saidLabel')}>
                {(input) => <TextArea {...input} rows={3} value={report.description} placeholder={say('clip.saidPlaceholder')} onChange={(e) => setReport({ ...report, description: e.target.value })} />}
              </Field>
            </div>
          )}

          {refusal && <InlineNotice tone="warning" role="alert">{refusal}</InlineNotice>}
        </div>
      )}
    </Dialog>
  );
}

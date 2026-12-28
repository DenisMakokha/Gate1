import React, { useEffect, useState } from 'react';
import { words } from '../../messages';
import oversightWords from '../../messages/oversight';
import { clipStates } from '../../services/oversight';
import { Button, DataTable, Dialog, Field, InlineNotice, Loading, Skeleton, StatusPill, TextArea, Timestamp, cx, formatBytes } from '../../ui';
import { DiskLine } from './parts';

const say = words(oversightWords);

/** A clip's state as a pill with a word: never colour alone. */
function ClipState({ group, value }) {
  const tone = ['copy_failed', 'unreadable', 'failed'].includes(value)
    ? 'danger'
    : value === 'stored' ? 'success' : ['copying', 'uploading', 'queued'].includes(value) ? 'primary' : 'neutral';

  return <StatusPill tone={tone}>{say(`states.${group}.${value}`) || value}</StatusPill>;
}

/**
 * The clips behind a number (05, section 3.4), newest first, with the nudge at hand.
 * `list` is what the page asked for: { editor, status } or null when closed.
 */
export function ClipListDialog({ list, clips, loading, failed, onClose, onNudge }) {
  const title = list ? say(`list.${list.status}`, { count: clips?.length ?? 0 }) : '';
  const columns = [
    { key: 'code', header: say('list.code'), render: (clip) => <span className="font-mono text-caption text-ink">{clip.clip_tag || '—'}</span> },
    { key: 'file', header: say('list.file'), render: (clip) => <span className="break-all text-caption text-ink">{clip.filename}</span> },
    { key: 'copied', header: say('list.copied'), render: (clip) => <Timestamp value={clip.copied_at} /> },
    { key: 'size', header: say('list.size'), align: 'end', render: (clip) => <span className="tabular">{formatBytes(clip.size_bytes)}</span> },
    {
      key: 'state',
      header: say('list.state'),
      render: (clip) => (
        <span className="flex flex-wrap items-center gap-1">
          {clipStates(clip).map((part) => <ClipState key={`${part.group}.${part.value}`} {...part} />)}
          {clip.storage_failed_at && <span className="text-caption text-ink-secondary">{say('list.failedAt')} <Timestamp value={clip.storage_failed_at} /></span>}
        </span>
      ),
    },
  ];

  return (
    <Dialog
      open={Boolean(list)}
      title={list ? `${title} · ${list.editor.name}` : ''}
      width="max-w-3xl"
      onClose={onClose}
      actions={list && [
        { label: say('list.nudge', { name: list.editor.name }), variant: 'secondary', onClick: () => onNudge(list.editor) },
      ]}
    >
      {loading && (
        <Loading>
          <div className="flex flex-col gap-2">{[0, 1, 2].map((at) => <Skeleton key={at} kind="text" />)}</div>
        </Loading>
      )}
      {failed && <InlineNotice role="alert" tone="danger">{say('list.loadFailed')}</InlineNotice>}
      {!loading && !failed && <DataTable caption={title} columns={columns} rows={clips || []} rowKey={(clip) => clip.media_id} empty={<p className="py-6 text-center text-body text-ink-secondary">{say('list.empty')}</p>} />}
    </Dialog>
  );
}

/** A nudge (05, section 3.5): a few words, sent as a notification the editor sees in Gate 1. */
export function NudgeDialog({ editor, sending, refused, onClose, onSend }) {
  const [message, setMessage] = useState('');

  // Each nudge starts with no words: the last ones are not someone else's to read
  useEffect(() => {
    if (editor) setMessage('');
  }, [editor]);

  return (
    <Dialog
      open={Boolean(editor)}
      title={editor ? say('nudge.title', { name: editor.name }) : ''}
      onClose={onClose}
      actions={[
        { label: say('nudge.send'), variant: 'primary', busy: sending, busyLabel: say('nudge.sending'), disabled: message.length > 500, onClick: () => onSend(message) },
      ]}
    >
      <div className="flex flex-col gap-3">
        <p>{say('nudge.body')}</p>
        {refused && <InlineNotice role="alert" tone="danger">{say('nudge.refused')}</InlineNotice>}
        <Field id="nudge-message" label={say('nudge.message')} help={message.length > 400 ? `${message.length} / 500` : undefined}>
          {(input) => (
            <TextArea
              {...input}
              rows={3}
              value={message}
              placeholder={say('nudge.placeholder')}
              onChange={(e) => setMessage(e.target.value)}
              disabled={sending}
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}

/** The number on file, as a link a phone can use. */
export function CallDialog({ person, onClose }) {
  return (
    <Dialog open={Boolean(person)} title={person ? say('exceptions.callTitle', { name: person.name }) : ''} onClose={onClose}>
      {person?.phone
        ? <p className="text-title text-ink"><a href={`tel:${person.phone.replace(/[^+\d]/g, '')}`} className="rounded-control focus-visible:outline-2 focus-visible:outline-primary">{person.phone}</a></p>
        : <p>{say('exceptions.noPhone', { name: person?.name ?? '' })}</p>}
    </Dialog>
  );
}

/** What the board knows of a computer: the device, when it was last seen, its disk. */
export function DeviceDialog({ row, onClose }) {
  return (
    <Dialog open={Boolean(row)} title={row ? say('exceptions.deviceTitle', { name: row.name }) : ''} onClose={onClose}>
      {row && (
        <dl className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <dt className="text-caption text-ink-secondary">{say('exceptions.agent')}</dt>
            <dd className="font-mono text-caption text-ink">{row.agent_id || '—'}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-caption text-ink-secondary">{say('exceptions.lastSeen')}</dt>
            <dd className="text-ink">{row.last_seen_at ? <Timestamp value={row.last_seen_at} /> : say('exceptions.noneYet')}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-caption text-ink-secondary">{say('editors.disk')}</dt>
            <dd><DiskLine disk={row.disk} /></dd>
          </div>
          {row.alerts.length > 0 && (
            <div className="flex flex-col gap-0.5">
              <dt className="text-caption text-ink-secondary">{say('exceptions.title')}</dt>
              <dd className="flex flex-wrap gap-1">{row.alerts.map((alert) => <StatusPill key={alert} tone="warning">{say(`alerts.${alert}`)}</StatusPill>)}</dd>
            </div>
          )}
        </dl>
      )}
    </Dialog>
  );
}

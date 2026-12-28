import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { words } from '../messages';
import notificationsWords from '../messages/notifications';
import { REFRESH_MS, byRead, kindOf, notificationService, targetOf } from '../services/notifications';
import { Banner, Button, EmptyState, InlineNotice, Loading, Skeleton, StatusPill, Timestamp, useToast, cx } from '../ui';

const say = words(notificationsWords);

/** What the server has told this person, unread first; the kit's toast (mounted by the app) confirms what was just done. */
export default function Notifications() {
  const navigate = useNavigate();
  const toast = useToast();
  const [notes, setNotes] = useState(null);
  const [unread, setUnread] = useState(0);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState('unread');
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    try {
      const answer = await notificationService.list();

      setNotes(byRead(answer.notifications || []));
      setUnread(answer.unread || 0);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();

    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') void load();
    }, REFRESH_MS);

    return () => clearInterval(timer);
  }, [load]);

  const markRead = async (note) => {
    setBusy(note.id);

    try {
      await notificationService.markRead(note.id);
      setNotes((current) => byRead((current || []).map((one) => (one.id === note.id ? { ...one, read_at: one.read_at || new Date().toISOString() } : one))));
      setUnread((count) => Math.max(0, count - 1));
    } finally {
      setBusy(null);
    }
  };

  const markAll = async () => {
    setBusy('all');

    try {
      await notificationService.markAllRead();
      await load();
      toast.show(say('saved'));
    } finally {
      setBusy(null);
    }
  };

  const shown = (notes || []).filter((note) => (filter === 'unread' ? !note.read_at : filter === 'read' ? Boolean(note.read_at) : true));

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-display text-ink">{say('title')}</h1>
        <p className="text-body text-ink-secondary">{say('lead')}</p>
      </header>

      {failed && !notes && <Banner tone="danger" title={say('loadFailed')} action={<Button onClick={load}>{say('retry')}</Button>} />}
      {failed && notes && <InlineNotice tone="warning">{say('loadFailed')}</InlineNotice>}

      {notes === null && !failed && (
        <Loading>
          <div className="flex flex-col gap-3">{[0, 1, 2].map((at) => <Skeleton key={at} kind="card" className="h-20" />)}</div>
        </Loading>
      )}

      {notes && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-2 rounded-pill bg-primary-soft px-3 py-1 text-label text-primary">
                <Bell className="h-4 w-4" aria-hidden="true" />
                {unread > 0 ? say('unread', { count: unread }) : say('none')}
              </span>
              <div role="group" aria-label={say('filterLabel')} className="flex items-center gap-1">
                {['unread', 'all', 'read'].map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setFilter(option)}
                    aria-pressed={filter === option}
                    className={cx('rounded-control px-3 py-1.5 text-label', filter === option ? 'bg-surface text-ink shadow-dialog border border-line-strong' : 'text-ink-secondary hover:bg-canvas')}
                  >
                    {say(`filters.${option}`)}
                  </button>
                ))}
              </div>
            </div>
            <Button variant="secondary" size="sm" disabled={unread === 0} busy={busy === 'all'} onClick={markAll}>{say('markAll')}</Button>
          </div>

          {shown.length === 0
            ? <EmptyState icon={Bell} title={notes.length === 0 ? say('empty') : say('emptyFilter')} />
            : (
              <ul className="flex flex-col gap-2">
                {shown.map((note) => {
                  const kind = kindOf(note);
                  const target = targetOf(note);

                  return (
                    <li key={note.id} className={cx('flex flex-wrap items-start gap-3 rounded-card border px-4 py-3', note.read_at ? 'border-line bg-surface' : 'border-line-strong bg-canvas')}>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusPill tone={kind.tone}>{kind.label}</StatusPill>
                          <p className="text-label text-ink">{note.title}</p>
                        </div>
                        <p className="mt-1 text-body text-ink-secondary">{note.body}</p>
                        <p className="mt-1 flex items-center gap-2 text-caption text-ink-muted">
                          <Timestamp value={note.created_at} />
                          {note.read_at && <span>· {say('read')}</span>}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {target && <Button variant="quiet" size="sm" onClick={() => navigate(target)}>{say(target === '/closeout' ? 'openCloseout' : 'open')}</Button>}
                        {!note.read_at && <Button variant="secondary" size="sm" busy={busy === note.id} onClick={() => markRead(note)}>{say('markRead')}</Button>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
        </>
      )}
    </div>
  );
}

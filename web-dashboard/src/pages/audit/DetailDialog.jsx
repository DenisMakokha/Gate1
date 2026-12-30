import React from 'react';
import { absoluteTime, Dialog } from '../../ui';
import { changesOf, roleWord, say } from './shared';

const Fact = ({ term, children }) => (
  <>
    <dt className="text-label text-ink-secondary">{term}</dt>
    <dd className="min-w-0 break-words text-body text-ink">{children}</dd>
  </>
);

/** One entry of the record in full: when, who, what, about what, what changed, from where, and its hash */
export default function DetailDialog({ entry, onClose }) {
  const changes = changesOf(entry);

  return (
    <Dialog
      open={Boolean(entry)}
      width="max-w-2xl"
      title={entry ? say('detail.title', { id: entry.id }) : ''}
      onClose={onClose}
    >
      {entry && (
        <div className="flex flex-col gap-5">
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
            <Fact term={say('detail.when')}>{absoluteTime(entry.created_at)}</Fact>
            <Fact term={say('detail.who')}>
              {entry.user?.name ?? say('system')}
              {entry.user?.email ? ` · ${entry.user.email}` : ''}
              {entry.user_role ? ` · ${say('detail.asRole', { role: roleWord(entry.user_role) })}` : ''}
            </Fact>
            <Fact term={say('detail.what')}>{entry.action}</Fact>
            <Fact term={say('detail.about')}>{entry.entity_type ? `${entry.entity_type} · ${entry.entity_id ?? '—'}` : '—'}</Fact>
            {entry.reason ? <Fact term={say('detail.reason')}>{entry.reason}</Fact> : null}
            <Fact term={say('detail.from')}>
              {say('detail.address')}: {entry.ip_address || '—'}
              {entry.device_id ? ` · ${say('detail.device')}: ${entry.device_id}` : ''}
              {entry.user_agent ? ` · ${say('detail.browser')}: ${entry.user_agent}` : ''}
            </Fact>
          </dl>

          <div className="flex flex-col gap-2">
            <h3 className="text-label font-semibold text-ink">{say('detail.changed')}</h3>
            {changes.length === 0 ? (
              <p className="text-caption text-ink-secondary">{say('detail.nothingChanged')}</p>
            ) : (
              <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-6 gap-y-1 rounded-control bg-canvas p-3">
                {changes.map((change) => (
                  <React.Fragment key={change.key}>
                    <dt className="break-all font-mono text-caption text-ink-secondary">{change.key}</dt>
                    <dd className="break-all font-mono text-caption text-ink">{change.before} → {change.after}</dd>
                  </React.Fragment>
                ))}
              </dl>
            )}
          </div>

          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
            <Fact term={say('detail.hash')}><code className="break-all font-mono text-caption text-ink">{entry.entry_hash || '—'}</code></Fact>
            <Fact term={say('detail.before')}><code className="break-all font-mono text-caption text-ink-secondary">{entry.prev_hash || '—'}</code></Fact>
          </dl>
        </div>
      )}
    </Dialog>
  );
}

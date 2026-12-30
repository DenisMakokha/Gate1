import React, { useRef, useState } from 'react';
import { Check, Copy, Upload } from 'lucide-react';
import { userService } from '../../services/api';
import users from '../../messages/users';
import { t, words } from '../../messages';
import { Button, DataTable, Field, InlineNotice, Select, TextArea, useToast } from '../../ui';
import { copyText } from './Invitations';
import { refusalOf } from '../refusal';

const say = words(users);


/** The lines of a CSV as people: name, email and an optional phone. A first line naming the columns is skipped; a line without a name and an address is left out. */
export function peopleOf(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => line.split(',').map((cell) => cell.trim().replace(/^"|"$/g, '')))
    .filter((cells) => !(cells[0]?.toLowerCase() === 'name' && cells[1]?.toLowerCase() === 'email'))
    .map((cells) => ({ name: cells[0] ?? '', email: cells[1] ?? '', phone: cells[2] ?? '' }))
    .filter((person) => person.name !== '' && person.email !== '');
}

/**
 * Many at once: a line a person, brought in with one role and, if chosen, one group (03, the
 * users routes). A manager's as well as an administrator's, for the roles the server lets them
 * give. Each account's password to start with is shown once, here, after the import.
 */
export default function Many({ roles, groups, mayGive }) {
  const toast = useToast();
  const file = useRef(null);

  const [text, setText] = useState('');
  const [role, setRole] = useState(mayGive.includes('editor') ? 'editor' : (mayGive[0] ?? ''));
  const [group, setGroup] = useState('');
  const [sending, setSending] = useState(false);
  const [own, setOwn] = useState(null);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);

  const give = roles.filter((one) => mayGive.includes(one.slug));
  const people = peopleOf(text);
  const groupOptions = [{ value: '', label: say('many.groupNone') }, ...(groups ?? []).map((one) => ({ value: String(one.id), label: one.name }))];

  const bring = async () => {
    setError(null);
    setResult(null);
    setCopied(false);

    if (people.length === 0) {
      setOwn(say('many.nothing'));

      return;
    }

    setOwn(null);
    setSending(true);

    try {
      const answer = await userService.bulkImport({ users: people, role, group_id: group || null, send_invitations: false });

      setResult(answer);
      setText('');
      toast.show(say('many.result.summary', { created: answer?.summary?.created ?? 0, skipped: answer?.summary?.skipped ?? 0, errors: answer?.summary?.errors ?? 0 }));
    } catch (caught) {
      setError(caught);
    } finally {
      setSending(false);
    }
  };

  const takeFile = (chosen) => {
    const first = chosen?.target?.files?.[0];

    if (!first) return;

    const reader = new FileReader();

    reader.onload = (event) => setText(String(event.target?.result ?? ''));
    reader.readAsText(first);
  };

  const copyAll = async () => {
    const lines = (result?.results?.created ?? []).map((one) => `${one.name},${one.email}${one.temp_password ? `,${one.temp_password}` : ''}`);

    if (await copyText(lines.join('\n'))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const made = result?.results?.created ?? [];
  const skipped = result?.results?.skipped ?? [];
  const unreadable = result?.results?.errors ?? [];

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="many-heading" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 lg:p-6">
        <div className="flex flex-col gap-0.5">
          <h2 id="many-heading" className="text-title text-ink">{say('many.heading')}</h2>
          <p className="max-w-3xl text-caption text-ink-secondary">{say((groups ?? []).length > 0 ? 'many.lead' : 'many.leadNoGroup')}</p>
        </div>

        <Field id="many-csv" label={say('many.csv.label')} help={say(people.length === 1 ? 'many.peopleOne' : 'many.peopleMany', { n: people.length })} error={own} forceError={own != null}>
          {(input) => <TextArea {...input} rows={8} value={text} spellCheck={false} placeholder={say('many.templateText')} onChange={(e) => setText(e.target.value)} />}
        </Field>

        <span className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => setText(say('many.templateText'))}>{say('many.template')}</Button>
          <Button variant="secondary" icon={Upload} onClick={() => file.current?.click()}>{say('many.file')}</Button>
          <input ref={file} type="file" accept=".csv,text/csv,text/plain" className="visually-hidden" onChange={takeFile} data-testid="many-file" />
        </span>

        <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
          <Field id="many-role" label={say('many.role')}>
            {(input) => <Select {...input} value={role} options={give.map((one) => ({ value: one.slug, label: one.name ?? t(`role.${one.slug}`) }))} onChange={(e) => setRole(e.target.value)} />}
          </Field>
          {/* As in an invitation: no groups to choose from means no group in particular */}
          {(groups ?? []).length > 0 && (
            <Field id="many-group" label={say('many.group')}>
              {(input) => <Select {...input} value={group} options={groupOptions} onChange={(e) => setGroup(e.target.value)} />}
            </Field>
          )}
        </div>

        <span className="flex items-center gap-3">
          <Button variant="primary" busy={sending} busyLabel={say('many.bringing')} disabled={!role || people.length === 0 || sending} onClick={bring}>{say('many.bring')}</Button>
        </span>

        {error && <InlineNotice tone="danger">{refusalOf(error, say('many.refused'))}</InlineNotice>}
      </section>

      {result && (
        <section aria-labelledby="many-result" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 lg:p-6">
          <div className="flex flex-col gap-0.5">
            <h2 id="many-result" className="text-title text-ink">{say('many.result.title')}</h2>
            <p className="text-caption text-ink-secondary">{say('many.result.summary', { created: result.summary?.created ?? made.length, skipped: result.summary?.skipped ?? skipped.length, errors: result.summary?.errors ?? unreadable.length })}</p>
          </div>

          {made.length > 0 && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-label font-semibold text-ink">{say('many.result.made')}</h3>
                <span className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" icon={copied ? Check : Copy} onClick={() => { void copyAll(); }}>{say('many.result.copyAll')}</Button>
                  {copied && <span className="text-caption text-success" role="status">{say('invitations.copied')}</span>}
                </span>
              </div>
              <InlineNotice tone="warning">{say('many.result.passwords')}</InlineNotice>
              <DataTable
                caption={say('many.result.made')}
                rowKey={(row) => String(row.email)}
                pageSize={10}
                rows={made}
                columns={[
                  { key: 'name', header: say('form.name'), render: (row) => <span className="font-medium text-ink">{row.name}</span> },
                  { key: 'email', header: say('form.email'), render: (row) => <span className="text-ink-secondary">{row.email}</span> },
                  { key: 'password', header: say('form.password'), render: (row) => <span className="font-mono text-caption text-ink">{row.temp_password ?? '—'}</span> },
                ]}
              />
            </div>
          )}

          {(skipped.length > 0 || unreadable.length > 0) && (
            <DataTable
              caption={say('many.result.title')}
              rowKey={(row) => String(row.email ?? row.line ?? JSON.stringify(row))}
              pageSize={10}
              rows={[...skipped.map((row) => ({ ...row, why: 'already' })), ...unreadable.map((row) => ({ ...row, why: 'unreadable' }))]}
              columns={[
                { key: 'email', header: say('form.email'), render: (row) => <span className="text-ink">{row.email ?? row.line ?? '—'}</span> },
                { key: 'why', header: say('many.result.why'), render: (row) => <span className="text-ink-secondary">{say(row.why === 'already' ? 'many.result.already' : 'many.result.unreadable')}{row.why === 'unreadable' && (row.reason || row.error) ? `: ${row.reason ?? row.error}` : ''}</span> },
              ]}
            />
          )}
        </section>
      )}
    </div>
  );
}

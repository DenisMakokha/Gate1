import React, { useEffect, useRef, useState } from 'react';
import { MemoryStick, PenLine, Undo2 } from 'lucide-react';
import { Button, Checkbox, Field, InlineNotice, Stepper, TextInput, cx } from '@gate1/ui';
import { list, t } from '../messages';
import {
  ADDRESS_PROBLEMS,
  APPROVAL_INTERVAL_MS,
  type Defaults,
  type Enrolment,
  type FolderReport,
  type ServerCheck,
  type ServerProblem,
  type TrustResult,
  type SignInResult,
} from './types';

/**
 * The first run (docs/upgrade/04-editor-agent.md, section 3): five screens, each with its
 * check before the next, and one thing to do on each. The work of every screen is the main
 * process's (core/device/onboarding.ts); this only asks and shows what comes back.
 */
type Props = { onDone: () => void; startAt?: number };

const STEPS = 'onboarding.steps';
const word = (path: string, key: string, params: Record<string, string | number> = {}) => t(`${path}.${key}`, params);
/** The first run's channels; the shell shows this page only where the bridge is */
const bridge = () => window.gate1!.onboarding!;

export default function OnboardingPage({ onDone, startAt = 0 }: Props) {
  const steps = list<string>(STEPS);
  const [step, setStep] = useState(startAt);
  const [defaults, setDefaults] = useState<Defaults | null>(null);
  const [couldNotStart, setCouldNotStart] = useState(false);
  const [trusted, setTrusted] = useState(false);
  const [signedInAs, setSignedInAs] = useState('');
  const [workingFolder, setWorkingFolder] = useState('');

  useEffect(() => {
    let live = true;

    window.gate1?.onboarding?.defaults()
      .then((found) => { if (live) setDefaults(found); })
      .catch(() => { if (live) setCouldNotStart(true); });

    return () => { live = false; };
  }, []);

  const go = (to: number) => setStep(Math.max(0, Math.min(steps.length - 1, to)));
  const frame = { steps, step, onBack: step > 0 ? () => go(step - 1) : null };

  return (
    <div className="gate1-kit flex h-screen flex-col bg-canvas">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-line bg-surface px-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-primary text-label text-surface" aria-hidden="true">G1</span>
          <span className="leading-tight">
            <span className="block text-label text-ink">{t('brand.name')}</span>
            <span className="block text-caption text-ink-muted">{t('onboarding.brandCaption')}</span>
          </span>
        </div>
        <span className="text-caption tabular text-ink-secondary">{t('onboarding.stepOf', { n: step + 1, total: steps.length })}</span>
      </header>

      {couldNotStart && (
        <main className="flex flex-col gap-3 p-4">
          <InlineNotice role="alert" tone="danger">{t('onboarding.couldNotStart')}</InlineNotice>
        </main>
      )}

      {defaults && step === 0 && (
        <Welcome {...frame} version={defaults.appVersion} onNext={() => go(1)} />
      )}
      {defaults && step === 1 && (
        <Server {...frame} initial={defaults.serverUrl} onTrusted={() => { setTrusted(true); go(2); }} />
      )}
      {defaults && step === 2 && (
        <SignIn {...frame} trusted={trusted} onSignedIn={(name) => { setSignedInAs(name); go(3); }} />
      )}
      {defaults && step === 3 && (
        <Folder
          {...frame}
          initial={defaults.workingFolder}
          neededFreeGb={defaults.neededFreeGb}
          signedInAs={signedInAs}
          onNext={(folder) => { setWorkingFolder(folder); go(4); }}
        />
      )}
      {defaults && step === 4 && (
        <Computer
          {...frame}
          initialName={defaults.computerName}
          initialStart={defaults.startAtLogin}
          workingFolder={workingFolder || defaults.workingFolder}
          onFolderLost={() => go(3)}
          onDone={onDone}
        />
      )}
    </div>
  );
}

type Frame = { steps: string[]; step: number; onBack: (() => void) | null };

/** One screen: where we are, what it asks, and at the bottom the way back and the one thing to do. */
function Screen({ steps, step, onBack, title, intro, onSubmit, primary, busy = false, children }: Frame & {
  title: string;
  intro?: string;
  onSubmit?: (event: React.FormEvent) => void;
  primary?: React.ReactNode;
  busy?: boolean;
  children: React.ReactNode;
}) {
  const body = (
    <>
      <main className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4 pt-5">
        <Stepper compact steps={steps} current={step} label={t('onboarding.title')} />
        <h1 className="text-title text-ink">{title}</h1>
        {intro && <p className="text-body text-ink-secondary">{intro}</p>}
        {children}
      </main>
      <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3">
        {onBack ? <Button onClick={onBack} disabled={busy}>{t('onboarding.back')}</Button> : <span aria-hidden="true" />}
        {primary}
      </footer>
    </>
  );

  // A screen with something to send is a form, so that Enter does what the primary button does
  return onSubmit ? (
    <form onSubmit={onSubmit} noValidate aria-busy={busy} className="flex min-h-0 flex-1 flex-col">{body}</form>
  ) : (
    <div className="flex min-h-0 flex-1 flex-col">{body}</div>
  );
}

const UNEXPECTED = () => t('onboarding.unexpected');

function Welcome({ onNext, version, ...frame }: Frame & { onNext: () => void; version: string }) {
  const icons = [MemoryStick, Undo2, PenLine];

  return (
    <Screen {...frame} title={t('onboarding.welcome.title')} primary={<Button variant="primary" onClick={onNext}>{t('onboarding.next')}</Button>}>
      <ul className="flex flex-col gap-4">
        {list<{ title: string; text: string }>('onboarding.welcome.lines').map((line, at) => {
          const Icon = icons[at];

          return (
            <li key={line.title} className="flex gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-card bg-primary-soft text-primary">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="text-body font-semibold text-ink">{line.title}</span>
                <span className="text-body text-ink-secondary">{line.text}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-auto pt-4 text-caption text-ink-muted">{word('onboarding.welcome', 'version', { version })}</p>
    </Screen>
  );
}

/** The authority's fingerprint in groups, to be read against the one on the NAS */
function Fingerprint({ value }: { value: string }) {
  const [scheme, hash = ''] = value.split('/');
  const groups = hash.match(/.{1,11}/g) ?? [];

  return (
    <div className="rounded-card border border-line bg-surface px-3 py-2.5 font-mono text-caption">
      <span className="text-ink-secondary">{scheme}/</span>
      <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 tracking-wide text-ink">
        {groups.map((group) => <span key={group}>{group}</span>)}
      </span>
    </div>
  );
}

function Server({ initial, onTrusted, ...frame }: Frame & { initial: string; onTrusted: () => void }) {
  const api = bridge();
  const [address, setAddress] = useState(initial);
  const [check, setCheck] = useState<ServerCheck | null>(null);
  const [checkedAt, setCheckedAt] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<'checking' | 'trusting' | null>(null);
  const [problem, setProblem] = useState<ServerProblem | 'unexpected' | null>(null);
  const addressField = useRef<HTMLInputElement>(null);

  // What was found belongs to the address it was found at
  const finding = check?.ok && checkedAt === address ? check : null;
  const fieldError = problem && problem !== 'unexpected' && ADDRESS_PROBLEMS.includes(problem) ? word('onboarding.server.errors', problem) : undefined;

  // After a wrong address, back to what was typed, once the field can be used again
  useEffect(() => {
    if (fieldError && !busy) addressField.current?.focus();
  }, [fieldError, busy]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;

    setProblem(null);

    if (!finding) {
      setBusy('checking');
      try {
        const result = await api.checkServer({ serverUrl: address });

        setCheck(result);
        setCheckedAt(address);
        if (!result.ok) setProblem(result.reason);
      } catch {
        setProblem('unexpected');
      } finally {
        setBusy(null);
      }
      return;
    }

    if (finding.kind === 'pinned' && !confirmed) return;

    setBusy('trusting');
    try {
      const result: TrustResult = await api.trustServer({ serverUrl: address, fingerprint: finding.kind === 'pinned' ? finding.fingerprint : null });

      if (result.ok) {
        onTrusted();
      } else {
        setProblem(result.reason);
        setConfirmed(false);
        if (result.reason === 'changed') {
          setCheck(null);
          setCheckedAt('');
        }
      }
    } catch {
      setProblem('unexpected');
    } finally {
      setBusy(null);
    }
  };

  const primary = finding ? (
    <Button type="submit" variant="primary" busy={busy === 'trusting'} busyLabel={word('onboarding.server', 'trusting')} disabled={finding.kind === 'pinned' && !confirmed}>
      {word('onboarding.server', 'trust')}
    </Button>
  ) : (
    <Button type="submit" variant="primary" busy={busy === 'checking'} busyLabel={word('onboarding.server', 'checking')}>
      {word('onboarding.server', 'check')}
    </Button>
  );

  return (
    <Screen {...frame} title={word('onboarding.server', 'title')} onSubmit={submit} primary={primary} busy={busy !== null}>
      <Field id="server-address" label={word('onboarding.server', 'address')} help={fieldError ? undefined : word('onboarding.server', 'addressHelp')} error={fieldError} forceError={Boolean(fieldError)}>
        {(input) => (
          <TextInput
            {...input}
            ref={addressField}
            value={address}
            onChange={(event) => { setAddress(event.target.value); setProblem(null); }}
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
            className="font-mono"
          />
        )}
      </Field>

      {problem && !fieldError && (
        <InlineNotice role="alert" tone="danger">{problem === 'unexpected' ? UNEXPECTED() : word('onboarding.server.errors', problem)}</InlineNotice>
      )}

      {finding?.kind === 'pinned' && (
        <div className="flex flex-col gap-3">
          <p className="text-body text-ink-secondary">{word('onboarding.server', 'pinnedIntro')}</p>
          <Fingerprint value={finding.fingerprint} />
          <Checkbox checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} label={word('onboarding.server', 'pinnedConfirm')} />
        </div>
      )}

      {finding?.kind === 'system-trusted' && (
        <InlineNotice tone="primary">{word('onboarding.server', 'systemTrusted')}</InlineNotice>
      )}
    </Screen>
  );
}

function SignIn({ trusted, onSignedIn, ...frame }: Frame & { trusted: boolean; onSignedIn: (name: string) => void }) {
  const api = bridge();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<Extract<SignInResult, { ok: false }> | null>(null);
  const [unexpected, setUnexpected] = useState(false);
  const emailField = useRef<HTMLInputElement>(null);

  useEffect(() => { emailField.current?.focus(); }, []);

  // After a wrong email or password, back to what was typed, once the form can be used again
  useEffect(() => {
    if (refused?.reason === 'credentials' && !busy) emailField.current?.focus();
  }, [refused, busy]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;

    setRefused(null);
    setUnexpected(false);
    setBusy(true);

    try {
      const result = await api.signIn({ email: email.trim(), password });

      if (result.ok) onSignedIn(result.user.name);
      else setRefused(result);
    } catch {
      setUnexpected(true);
    } finally {
      setBusy(false);
    }
  };

  const notice = unexpected ? { tone: 'danger' as const, text: UNEXPECTED() }
    : refused?.reason === 'waiting' ? { tone: 'warning' as const, text: refused.message || word('onboarding.signIn', 'server') }
    : refused && refused.reason !== 'credentials' ? { tone: 'danger' as const, text: word('onboarding.signIn', refused.reason === 'not-signed-in' ? 'server' : refused.reason) }
    : null;
  const wrong = refused?.reason === 'credentials' ? word('onboarding.signIn', 'credentials') : undefined;

  return (
    <Screen
      {...frame}
      title={word('onboarding.signIn', 'title')}
      intro={word('onboarding.signIn', 'intro')}
      onSubmit={submit}
      busy={busy}
      primary={<Button type="submit" variant="primary" busy={busy} busyLabel={word('onboarding.signIn', 'busy')}>{word('onboarding.signIn', 'submit')}</Button>}
    >
      {trusted && <InlineNotice tone="success">{word('onboarding.server', 'trusted')}</InlineNotice>}
      {notice && <InlineNotice role="alert" tone={notice.tone}>{notice.text}</InlineNotice>}

      <Field id="sign-in-email" label={word('onboarding.signIn', 'email')} help={wrong ? undefined : word('onboarding.signIn', 'emailHelp')} error={wrong} forceError={Boolean(wrong)}>
        {(input) => (
          <TextInput
            {...input}
            ref={emailField}
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        )}
      </Field>
      <Field id="sign-in-password" label={word('onboarding.signIn', 'password')}>
        {(input) => (
          <TextInput
            {...input}
            type="password"
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        )}
      </Field>
    </Screen>
  );
}

const rounded = (gb: number) => Math.round(gb).toLocaleString('en-GB');

function Folder({ initial, neededFreeGb, signedInAs, onNext, ...frame }: Frame & {
  initial: string;
  neededFreeGb: number;
  signedInAs: string;
  onNext: (folder: string) => void;
}) {
  const api = bridge();
  const [folder, setFolder] = useState(initial);
  const [report, setReport] = useState<FolderReport | null>(null);
  const [looking, setLooking] = useState(true);
  const [failed, setFailed] = useState('');

  const look = async (at: string) => {
    setLooking(true);
    setFailed('');
    try {
      setReport(await api.inspectFolder({ folder: at }));
    } catch {
      setFailed(UNEXPECTED());
    } finally {
      setLooking(false);
    }
  };

  // The folder offered is looked at as soon as the screen opens
  useEffect(() => { void look(folder); /* once, for the folder it opens with */ }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = async () => {
    try {
      const chosen = await api.chooseFolder({ current: folder });

      if (!chosen.cancelled && chosen.folder) {
        setFolder(chosen.folder);
        await look(chosen.folder);
      }
    } catch {
      setFailed(UNEXPECTED());
    }
  };

  const create = async () => {
    setLooking(true);
    try {
      const made = await api.createFolder({ folder });

      if (made.ok) setReport(made.report);
      else setFailed(word('onboarding.folder', 'createFailed', { message: made.message }));
    } catch {
      setFailed(UNEXPECTED());
    } finally {
      setLooking(false);
    }
  };

  const summary = report?.exists && report.freeGb !== null
    ? word('onboarding.folder', 'summary', {
      disk: word('onboarding.folder.disk', report.diskType),
      free: rounded(report.freeGb),
      encryption: word('onboarding.folder.encryption', report.encryption),
    })
    : '';
  const room = { free: report?.freeGb === null ? '' : rounded(report?.freeGb ?? 0), gb: neededFreeGb };

  return (
    <Screen
      {...frame}
      title={word('onboarding.folder', 'title')}
      intro={word('onboarding.folder', 'intro', { gb: neededFreeGb })}
      onSubmit={(event) => { event.preventDefault(); if (report?.ok && !looking) onNext(folder); }}
      busy={looking}
      primary={<Button type="submit" variant="primary" disabled={!report?.ok || looking}>{t('onboarding.next')}</Button>}
    >
      {signedInAs && <InlineNotice tone="success">{word('onboarding.signIn', 'done', { name: signedInAs })}</InlineNotice>}

      <div className="flex flex-col gap-2 rounded-card border border-line bg-surface p-3">
        <span className="text-label text-ink">{word('onboarding.folder', 'folder')}</span>
        <span className="break-all font-mono text-caption text-ink-secondary">{folder}</span>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button size="sm" onClick={() => void choose()} disabled={looking}>{word('onboarding.folder', 'choose')}</Button>
          {report?.problems.includes('missing') && (
            <Button size="sm" onClick={() => void create()} disabled={looking}>{word('onboarding.folder', 'create')}</Button>
          )}
        </div>
      </div>

      {looking && <p className="text-body text-ink-secondary" role="status">{word('onboarding.folder', 'looking')}</p>}

      {!looking && report && (
        <div className="flex flex-col gap-2" aria-live="polite">
          {summary && <p className={cx('text-body text-ink', report.ok && 'font-semibold')}>{summary}</p>}
          {report.problems.map((at) => (
            <InlineNotice key={at} role="alert" tone="danger">{word('onboarding.folder.problems', at, room)}</InlineNotice>
          ))}
          {report.warnings.map((at) => (
            <InlineNotice key={at} tone="warning">{word('onboarding.folder.warnings', at)}</InlineNotice>
          ))}
        </div>
      )}

      {failed && <InlineNotice role="alert" tone="danger">{failed}</InlineNotice>}
    </Screen>
  );
}

function Computer({ initialName, initialStart, workingFolder, onFolderLost, onDone, ...frame }: Frame & {
  initialName: string;
  initialStart: boolean;
  workingFolder: string;
  onFolderLost: () => void;
  onDone: () => void;
}) {
  const api = bridge();
  const [name, setName] = useState(initialName);
  const [startAtLogin, setStartAtLogin] = useState(initialStart);
  const [busy, setBusy] = useState(false);
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [unexpected, setUnexpected] = useState(false);
  const asking = useRef(false);

  const waiting = enrolment?.state === 'pending';

  // While an administrator has not said yes, asked again until the answer changes
  useEffect(() => {
    if (!waiting) return;

    const timer = window.setInterval(async () => {
      if (asking.current) return;
      asking.current = true;
      try {
        setEnrolment(await api.approval());
      } catch {
        // Not answered this time: asked again at the next turn
      } finally {
        asking.current = false;
      }
    }, APPROVAL_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  const join = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !name.trim()) return;

    setBusy(true);
    setUnexpected(false);

    try {
      const result = await api.enrol({ name: name.trim(), startAtLogin, workingFolder });

      // The folder is looked at once more as this computer joins; if it no longer does, back to it
      if (!result.folder.ok) {
        onFolderLost();
        return;
      }
      setEnrolment(result.enrolment);
    } catch {
      setUnexpected(true);
    } finally {
      setBusy(false);
    }
  };

  const refused = enrolment?.state === 'refused' ? enrolment : null;
  // What the server said, when it said more than "no"
  const said = refused?.reason === 'server' && refused.message && !/^The server (did not|refused)/.test(refused.message) ? refused.message : '';

  const primary = enrolment?.state === 'approved' ? (
    <Button variant="primary" onClick={onDone}>{t('onboarding.start')}</Button>
  ) : waiting ? null : enrolment ? (
    <Button type="submit" variant="primary" busy={busy} busyLabel={word('onboarding.computer', 'joining')}>{t('onboarding.tryAgain')}</Button>
  ) : (
    <Button type="submit" variant="primary" busy={busy} busyLabel={word('onboarding.computer', 'joining')} disabled={!name.trim()}>{word('onboarding.computer', 'join')}</Button>
  );

  return (
    <Screen {...frame} title={word('onboarding.computer', 'title')} intro={word('onboarding.computer', 'intro')} onSubmit={join} primary={primary} busy={busy}>
      <Field id="computer-name" label={word('onboarding.computer', 'name')}>
        {(input) => <TextInput {...input} value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" spellCheck={false} />}
      </Field>
      <Checkbox checked={startAtLogin} onChange={(event) => setStartAtLogin(event.target.checked)} label={word('onboarding.computer', 'startAtLogin')} />

      {unexpected && <InlineNotice role="alert" tone="danger">{UNEXPECTED()}</InlineNotice>}

      {waiting && <InlineNotice role="status" tone="primary">{word('onboarding.computer', 'waiting')}</InlineNotice>}
      {enrolment?.state === 'approved' && <InlineNotice role="status" tone="success">{word('onboarding.computer', 'joined', { agentId: enrolment.agentId })}</InlineNotice>}
      {enrolment?.state === 'revoked' && <InlineNotice role="alert" tone="danger">{word('onboarding.computer', 'revoked')}</InlineNotice>}
      {enrolment?.state === 'owned-by-another' && <InlineNotice role="alert" tone="danger">{word('onboarding.computer', 'owned-by-another')}</InlineNotice>}
      {refused && (
        <InlineNotice role="alert" tone="danger">
          {word('onboarding.computer.refused', refused.reason)}
          {said && <span className="block text-ink-secondary">{said}</span>}
        </InlineNotice>
      )}
    </Screen>
  );
}

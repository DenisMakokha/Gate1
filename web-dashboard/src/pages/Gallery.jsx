import React, { useEffect, useState } from 'react';
import { Camera, Palette } from 'lucide-react';
import {
  Banner, Board, BoardCard, Button, Checkbox, Count, DataTable, Dialog, EmptyState, Field, InlineNotice, Loading, Progress,
  RadioGroup, Select, Skeleton, StatusPill, Stepper, Tabs, TextArea, TextInput, Timestamp, ToastProvider, useToast, kit,
} from '../ui';

// For developers only, and only outside a production build: every component of the kit in every state,
// so that a change is seen here before it reaches a screen (docs/upgrade/08-design-system-and-ux.md, section 11).

const NOW = new Date('2026-12-27T14:02:04Z');
const ago = (seconds) => new Date(NOW.getTime() - seconds * 1000);

function ToastExample() {
  const toast = useToast();

  return (
    <div className="flex gap-2">
      <Button onClick={() => toast.show('Saved')}>Show a toast</Button>
      <Button onClick={() => toast.show('This card could not be checked.', { tone: 'warning' })}>A warning</Button>
    </div>
  );
}

/** A table whose order the page keeps: the header says which column it is sorted by, and which way. */
function SortableTableExample() {
  const [sort, setSort] = useState({ key: null, dir: 'asc' });
  const rows = [
    { card: 'SD-014', clips: 10, state: 'Verified' },
    { card: 'SD-015', clips: 8, state: 'Needs a name' },
  ].sort((a, b) => (sort.key === null ? 0 : (sort.dir === 'asc' ? a[sort.key] - b[sort.key] : b[sort.key] - a[sort.key])));

  const onSort = (key) => setSort((current) => ({ key, dir: current.key === key && current.dir === 'asc' ? 'desc' : 'asc' }));

  return (
    <DataTable
      caption="Cards"
      rowKey={(row) => row.card}
      sort={sort}
      onSort={onSort}
      columns={[
        { key: 'card', header: 'Card', sortable: true },
        { key: 'clips', header: 'Clips', align: 'end', sortable: true },
        { key: 'state', header: 'State', render: (row) => <StatusPill tone={row.state === 'Verified' ? 'success' : 'warning'}>{row.state}</StatusPill> },
      ]}
      rows={rows}
    />
  );
}

function RadioGroupExample({ answer }) {
  const [chosen, setChosen] = useState(answer);

  return <RadioGroup label="Did the person consent?" options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} value={chosen} onChange={setChosen} />;
}

function DialogExample() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>Ask to clear SD-014</Button>
      <Dialog
        open={open}
        title="Clear SD-014?"
        onClose={() => setOpen(false)}
        actions={[
          { label: 'Keep clips', onClick: () => setOpen(false) },
          { label: 'Clear card', variant: 'danger', onClick: () => setOpen(false) },
        ]}
      >
        The 10 copied clips stay on this computer and on the server.
      </Dialog>
    </>
  );
}

/** Every component of the kit, with every state it has. A test fails when one is missing. */
export const gallerySections = [
  {
    name: 'Button',
    states: ['Primary', 'Secondary', 'Quiet', 'Danger', 'Busy', 'Disabled', 'Small'],
    examples: {
      Primary: <Button variant="primary">Save</Button>,
      Secondary: <Button>Cancel</Button>,
      Quiet: <Button variant="quiet">Skip this step</Button>,
      Danger: <Button variant="danger">Delete</Button>,
      Busy: <Button variant="primary" busy busyLabel="Saving…">Save</Button>,
      Disabled: <Button variant="primary" disabled>Save</Button>,
      Small: <Button size="sm">Previous</Button>,
    },
  },
  {
    name: 'Field',
    states: ['With help', 'With an error', 'Several lines'],
    examples: {
      'With help': (
        <Field label="Server" help="The address on the label of the NAS.">
          {(input) => <TextInput {...input} placeholder="https://gate1.local" />}
        </Field>
      ),
      'With an error': (
        <Field label="Email" error="Enter the email you sign in with." forceError>
          {(input) => <TextInput {...input} type="email" defaultValue="mary" />}
        </Field>
      ),
      'Several lines': (
        <Field label="What went wrong?">
          {(input) => <TextArea {...input} placeholder="The card stopped at clip 4 of 10." />}
        </Field>
      ),
    },
  },
  {
    name: 'Select',
    states: ['Default', 'Wrong'],
    examples: {
      Default: <Select aria-label="System" placeholder="Choose a system" options={[{ value: 'win', label: 'Windows' }, { value: 'mac', label: 'macOS' }, { value: 'linux', label: 'Linux' }]} />,
      Wrong: <Select aria-label="System" invalid defaultValue="" options={[{ value: 'win', label: 'Windows' }, { value: 'mac', label: 'macOS' }]} />,
    },
  },
  {
    name: 'StatusPill',
    states: ['Success', 'Warning', 'Danger', 'Primary', 'Neutral'],
    examples: {
      Success: <StatusPill tone="success">Verified</StatusPill>,
      Warning: <StatusPill tone="warning">Needs a name</StatusPill>,
      Danger: <StatusPill tone="danger">Copy stopped</StatusPill>,
      Primary: <StatusPill tone="primary">Syncing</StatusPill>,
      Neutral: <StatusPill>Not started</StatusPill>,
    },
  },
  {
    name: 'Count',
    states: ['Headline', 'In a line', 'Without a time'],
    examples: {
      Headline: <Count label="Undecided" value={12480} at={ago(4)} now={NOW} />,
      'In a line': <Count inline label="Synced" value={480} at={ago(12)} now={NOW} />,
      'Without a time': <Count label="Cards today" value={30} />,
    },
  },
  {
    name: 'Progress',
    states: ['Partly', 'In percent', 'Finished', 'Bar only'],
    examples: {
      Partly: <Progress value={7} max={10} label="Copied" />,
      'In percent': <Progress value={43} max={100} label="Uploaded" show="percent" />,
      Finished: <Progress value={10} max={10} label="Verified" tone="success" />,
      'Bar only': <Progress value={412} max={2000} label="Disk" show="none" />,
    },
  },
  {
    name: 'Banner',
    states: ['Information', 'Good news', 'Waiting', 'Wrong now', 'Sticky'],
    examples: {
      Information: <Banner title="Showing the situation as of 14:02.">The server has not answered for a minute.</Banner>,
      'Good news': <Banner tone="success" title="All 10 clips are verified." />,
      Waiting: <Banner tone="warning" title="6 clips still need a name.">They are listed on the Tagging screen.</Banner>,
      'Wrong now': <Banner tone="danger" title="This card could not be checked.">Try another USB port, or ask your group leader.</Banner>,
      Sticky: <BannerDemo />,
    },
  },
  {
    name: 'Toast',
    states: ['Confirmation'],
    examples: { Confirmation: <ToastExample /> },
  },
  {
    name: 'EmptyState',
    states: ['Nothing yet'],
    examples: {
      'Nothing yet': <EmptyState icon={Camera} title="No cards yet" action={<Button variant="primary">Copy all</Button>}>Insert a card to begin.</EmptyState>,
    },
  },
  {
    name: 'DataTable',
    wide: true,
    states: ['Rows', 'Sorted', 'Empty'],
    examples: {
      Rows: (
        <DataTable
          caption="Cards"
          rowKey={(row) => row.card}
          columns={[
            { key: 'card', header: 'Card' },
            { key: 'clips', header: 'Clips', align: 'end' },
            { key: 'state', header: 'State', render: (row) => <StatusPill tone={row.state === 'Verified' ? 'success' : 'warning'}>{row.state}</StatusPill> },
            { key: 'action', header: '', render: (row) => <Button size="sm" variant="quiet">Open {row.card}</Button> },
          ]}
          rows={[
            { card: 'SD-014', clips: 10, state: 'Verified' },
            { card: 'SD-015', clips: 8, state: 'Needs a name' },
          ]}
        />
      ),
      Sorted: <SortableTableExample />,
      Empty: <DataTable caption="Cards" rowKey={(row) => row.card} columns={[{ key: 'card', header: 'Card' }]} rows={[]} />,
    },
  },
  {
    name: 'Board',
    wide: true,
    states: ['Cards by urgency'],
    examples: {
      'Cards by urgency': (
        <Board title="Groups">
          <BoardCard name="Alpha" counts={[{ label: 'Clips', value: 120 }, { label: 'Undecided', value: 6 }]} progress={{ value: 114, max: 120, label: 'Named' }} urgency="warning" />
          <BoardCard name="Beta" counts={[{ label: 'Clips', value: 40 }, { label: 'Failed', value: 2 }]} progress={{ value: 20, max: 40, label: 'Copied' }} urgency="danger" footnote="Card reader is slow: 11 MB/s" />
          <BoardCard name="Gamma" counts={[{ label: 'Clips', value: 96 }]} progress={{ value: 96, max: 96, label: 'Named' }} urgency="success" />
        </Board>
      ),
    },
  },
  {
    name: 'Checkbox',
    states: ['Chosen', 'Not chosen', 'Switched off'],
    examples: {
      Chosen: <Checkbox label="Start Gate 1 at login" defaultChecked />,
      'Not chosen': <Checkbox label="I compared it. It matches." />,
      'Switched off': <Checkbox label="Copy sidecar files" defaultChecked disabled />,
    },
  },
  {
    name: 'RadioGroup',
    states: ['Answered yes', 'Answered no', 'Switched off'],
    examples: {
      'Answered yes': <RadioGroupExample answer="yes" />,
      'Answered no': <RadioGroupExample answer="no" />,
      'Switched off': <RadioGroup label="Did the person consent?" options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} value="no" disabled />,
    },
  },
  {
    name: 'Dialog',
    states: ['A decision'],
    examples: { 'A decision': <DialogExample /> },
  },
  {
    name: 'Tabs',
    wide: true,
    states: ['Two of three parts, one with a count', 'The last chosen'],
    examples: {
      'Two of three parts, one with a count': <Tabs tabs={[{ key: 'a', label: 'Local cleanup' }, { key: 'b', label: 'Removal requests', count: 2 }, { key: 'c', label: 'Retention' }]} value="b" onChange={() => undefined} aria-label="Data protection" />,
      'The last chosen': <Tabs tabs={[{ key: 'a', label: 'Local cleanup' }, { key: 'b', label: 'Removal requests', count: 0 }, { key: 'c', label: 'Retention' }]} value="c" onChange={() => undefined} aria-label="Data protection" />,
    },
  },
  {
    name: 'Stepper',
    wide: true,
    states: ['Third of five', 'Compact, as in the agent window'],
    examples: {
      'Third of five': <Stepper label="First run" current={2} steps={['Welcome', 'Server', 'Sign in', 'Folder', 'This computer']} />,
      'Compact, as in the agent window': <div className="w-[428px]"><Stepper compact label="First run" current={4} steps={['Welcome', 'Server', 'Sign in', 'Folder', 'This computer']} /></div>,
    },
  },
  {
    name: 'Skeleton',
    states: ['Shapes', 'While loading'],
    examples: {
      Shapes: (
        <div className="flex flex-col gap-2">
          <Skeleton kind="title" />
          <Skeleton kind="text" />
          <Skeleton kind="text" width="70%" />
        </div>
      ),
      'While loading': (
        <Loading>
          <Skeleton kind="card" />
        </Loading>
      ),
    },
  },
  {
    name: 'Timestamp',
    states: ['Seconds', 'Minutes', 'Hours', 'A date'],
    examples: {
      Seconds: <Timestamp value={ago(4)} now={NOW} />,
      Minutes: <Timestamp value={ago(12 * 60)} now={NOW} />,
      Hours: <Timestamp value={ago(3 * 3600)} now={NOW} />,
      'A date': <Timestamp value={new Date('2026-12-20T09:30:00Z')} now={NOW} />,
    },
  },
  {
    name: 'InlineNotice',
    states: ['With its fix', 'Wrong', 'Resolved'],
    examples: {
      'With its fix': <InlineNotice tone="warning" action={<Button size="sm" variant="quiet">Name it</Button>}>This clip still needs a name.</InlineNotice>,
      Wrong: <InlineNotice tone="danger">This file is not on this computer any more.</InlineNotice>,
      Resolved: <InlineNotice tone="success">Copied again from the card.</InlineNotice>,
    },
  },
];

function BannerDemo() {
  const [shown, setShown] = useState(true);

  useEffect(() => {
    if (!shown) {
      const timer = setTimeout(() => setShown(true), 3000);

      return () => clearTimeout(timer);
    }

    return undefined;
  }, [shown]);

  return shown ? (
    <Banner tone="warning" title="This computer has no disk encryption." sticky onDismiss={() => setShown(false)}>
      Your group leader has been told. Clips can be copied all the same.
    </Banner>
  ) : (
    <p className="text-caption text-ink-secondary">Dismissed. It comes back in three seconds for this example.</p>
  );
}

function Section({ section }) {
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-title text-ink">{section.name}</h2>
        <p className="text-caption text-ink-secondary">States: {section.states.join(' · ')}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {section.states.map((state) => (
          <figure key={state} className={section.wide ? 'rounded-card border border-line bg-surface p-4 lg:col-span-2' : 'rounded-card border border-line bg-surface p-4'}>
            <figcaption className="mb-3 text-caption text-ink-secondary">{state}</figcaption>
            {section.examples[state]}
          </figure>
        ))}
      </div>
    </section>
  );
}

/** The Gallery: every component of the kit, in every state, in one place */
export default function Gallery() {
  return (
    <ToastProvider>
      <main className="mx-auto flex max-w-6xl flex-col gap-12 p-6">
        <header className="flex flex-col gap-2">
          <h1 className="text-display text-ink">Gallery</h1>
          <p className="text-body text-ink-secondary">
            Every component of the kit in every state, from <code>design/tokens.json</code>. For developers, outside production builds.
          </p>
          <p className="text-caption text-ink-muted">
            <Palette className="mr-1 inline h-4 w-4" aria-hidden="true" />
            {Object.keys(kit).length} components · {gallerySections.reduce((sum, section) => sum + section.states.length, 0)} states
          </p>
        </header>
        {gallerySections.map((section) => (
          <Section key={section.name} section={section} />
        ))}
      </main>
    </ToastProvider>
  );
}

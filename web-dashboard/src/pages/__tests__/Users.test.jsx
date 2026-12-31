import React from 'react';
import { AxiosError } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../ui';
import { api } from '../../services/api';
import usersWords from '../../messages/users';
import { MAY_GIVE, mayGiveOf } from '../Users';
import { peopleOf } from '../users/Many';
import Users from '../Users';
import approvalsWords from '../../messages/approvals';
import { words } from '../../messages';

const approvalsSay = words(approvalsWords);

const say = (path, params) => {
  const found = path.split('.').reduce((node, part) => (node == null ? node : node[part]), usersWords);

  return typeof found === 'string' ? found.replace(/\{(\w+)\}/g, (match, name) => (params && name in params ? String(params[name]) : match)) : path;
};

const answer = (config, status, data) => ({ status, data, statusText: '', headers: {}, config });
const refuse = (config, status, data) => { throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, answer(config, status, data)) };

const ROLES = [
  { id: 1, name: 'Administrator', slug: 'admin' }, { id: 2, name: 'Team lead', slug: 'team-lead' }, { id: 3, name: 'Group leader', slug: 'group-leader' },
  { id: 4, name: 'QA lead', slug: 'qa-lead' }, { id: 5, name: 'QA', slug: 'qa' }, { id: 6, name: 'Backup lead', slug: 'backup-lead' }, { id: 7, name: 'Backup', slug: 'backup' },
  { id: 8, name: 'Editor', slug: 'editor' }, { id: 9, name: 'Broadcast', slug: 'broadcast' },
];
const GROUPS = [{ id: 3, name: 'East', group_code: 'G-01', event_id: 7, event: { id: 7, name: 'Nairobi 2026' } }, { id: 4, name: 'West', group_code: 'G-02', event_id: 7, event: { id: 7, name: 'Nairobi 2026' } }];
const AT = '2026-11-02T08:00:00.000000Z';

const aPerson = (over) => ({ id: 50, name: 'Rose Awiti', email: 'rose@example.com', phone: '', is_active: true, approval_status: 'approved', created_at: AT, roles: [{ id: 8, name: 'Editor', slug: 'editor' }], ...over });

const ADMIN = { id: 5, name: 'Administrator', email: 'who@example.com', roles: ['admin'], is_active: true };
const people = [
  aPerson({ id: 5, name: 'Administrator', email: 'who@example.com', roles: [{ id: 1, name: 'Administrator', slug: 'admin' }] }),
  aPerson({ id: 50, name: 'Joe Wafula', email: 'joe@example.com', phone: '+254 700 000 009', is_active: true, approval_status: 'pending', roles: [] }),
  aPerson({ id: 51, name: 'John Kariuki', email: 'john@example.com', phone: '+254 700 000 001', is_active: false }),
  aPerson({ id: 52, name: 'Mary Wanjiku', email: 'mary@example.com', roles: [{ id: 8, name: 'Editor', slug: 'editor' }, { id: 4, name: 'QA lead', slug: 'qa-lead' }] }),
];

/** The server for the page: accounts, roles, groups, invitations and the import, each overridable. */
function usersServer({ who = ADMIN, onRequest } = {}) {
  const asked = [];
  let accounts = [...people];

  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(who));

  api.defaults.adapter = async (config) => {
    const call = { method: config.method, url: config.url, body: config.data ? JSON.parse(config.data) : null, params: config.params ?? {} };

    asked.push(call);

    const taken = onRequest?.(call, { accounts: () => accounts });

    if (taken) {
      if ((taken.status ?? 200) >= 400) refuse(config, taken.status, taken.data);

      return answer(config, taken.status ?? 200, taken.data ?? {});
    }

    if (call.url === '/auth/me') return answer(config, 200, { user: who });
    if (call.url === '/events/active') return answer(config, 200, { event: null });
    if (call.url === '/users/roles') return answer(config, 200, ROLES);
    if (call.url === '/groups') return answer(config, 200, { data: GROUPS });
    if (/^\/registrations\/\d+\/approve$/.test(call.url)) {
      const one = accounts.find((account) => String(account.id) === call.url.split('/')[2]);

      accounts = accounts.map((account) => (account === one ? { ...account, approval_status: 'approved', roles: [ROLES.find((role) => role.slug === 'editor')] } : account));

      return answer(config, 200, { message: 'User approved successfully', user: one, mailed: false });
    }
    if (call.url === '/users' && call.method === 'get') {
      const search = (call.params.search ?? '').toLowerCase();
      const role = call.params.role ?? '';
      const standing = call.params.status ?? '';
      const rows = accounts.filter((one) => (search === '' || one.name.toLowerCase().includes(search) || one.email.toLowerCase().includes(search)) && (role === '' || one.roles.some((r) => r.slug === role)) && (standing === '' || (standing === 'active') === one.is_active));

      return answer(config, 200, { data: rows, current_page: 1, last_page: 3, total: 45, per_page: 20 });
    }
    if (call.url === '/users' && call.method === 'post') {
      const made = aPerson({ id: 90, name: call.body.name, email: call.body.email, phone: call.body.phone, is_active: call.body.is_active, roles: ROLES.filter((role) => call.body.roles.includes(role.slug)) });

      accounts.push(made);

      return answer(config, 201, made);
    }
    if (call.method === 'put' && /^\/users\/\d+$/.test(call.url)) {
      const id = call.url.split('/')[2];

      accounts = accounts.map((one) => (String(one.id) === id ? { ...one, name: call.body.name, email: call.body.email, phone: call.body.phone, is_active: call.body.is_active, roles: ROLES.filter((role) => call.body.roles.includes(role.slug)) } : one));

      return answer(config, 200, { message: 'User updated successfully', user: accounts.find((one) => String(one.id) === id) });
    }
    if (/^\/users\/\d+\/toggle-status$/.test(call.url)) {
      if (call.url.includes('/users/5/')) refuse(config, 422, { message: 'Cannot deactivate your own account' });

      accounts = accounts.map((one) => (String(one.id) === call.url.split('/')[2] ? { ...one, is_active: !one.is_active } : one));

      return answer(config, 200, { message: 'User status updated' });
    }
    if (call.method === 'delete' && /^\/users\/\d+$/.test(call.url)) {
      accounts = accounts.filter((one) => String(one.id) !== call.url.split('/')[2]);

      return answer(config, 200, { message: 'User deleted successfully' });
    }
    if (call.url === '/users/invitations' && call.method === 'get') {
      return answer(config, 200, { invitations: [{ id: 7, token: 'tok-00000000000000000000000000000007', role: 'editor', group_id: 3, group_name: 'East', max_uses: 10, uses_count: 4, remaining: 6, created_by: 'Administrator', expires_at: '2027-01-05T10:00:00.000000Z', link: 'https://gate1.local/dashboard/register?token=tok-00000000000000000000000000000007' }] });
    }
    if (call.url === '/users/invitations' && call.method === 'post') {
      return answer(config, 201, { message: 'Invitation created', invitation: { id: 8, token: 'tok-00000000000000000000000000000008', role: call.body.role, group_id: call.body.group_id, max_uses: call.body.max_uses, expires_at: '2027-01-12T10:00:00.000000Z', link: `https://gate1.local/dashboard/register?token=tok-00000000000000000000000000000008` } });
    }
    if (call.method === 'delete' && /^\/users\/invitations\/\d+$/.test(call.url)) return answer(config, 200, { message: 'Invitation revoked' });
    if (call.url === '/users/bulk-import') {
      return answer(config, 200, {
        message: 'Bulk import completed',
        results: {
          created: [{ id: 91, name: 'Rose Awiti', email: 'rose2@example.com', temp_password: 'start-pass-1', invitation_token: null }],
          skipped: [{ row: 3, email: 'john@example.com', reason: 'Email already exists' }],
          errors: [],
        },
        summary: { total: 2, created: 1, skipped: 1, errors: 0 },
      });
    }

    throw new Error(`No answer for ${call.method} ${call.url}`);
  };

  return { asked };
}

const settled = async () => {
  await screen.findByRole('tab', { name: 'Invitations' });
};

/** No word is shown as the name it is kept under ("accounts.loadFailed"): a path left in the page is a word missing */
const noRawWords = () => expect(document.body.textContent).not.toMatch(/(?<![@\w.])[a-z]+\.[a-z][A-Za-z]*\b(?!\.[a-z])/);

const renderAt = () => render(<AuthProvider><ToastProvider><Users /></ToastProvider></AuthProvider>);

afterEach(cleanup);

describe('the helpers of Users', () => {
  it('the roles a manager may give are the server’s, and nobody else gives any', () => {
    expect(mayGiveOf(ADMIN)).toBe('admin');
    expect(MAY_GIVE['group-leader']).toEqual(['editor']);
    expect(mayGiveOf({ roles: ['editor'] })).toBe('');
    expect(MAY_GIVE.admin).not.toContain('broadcast');
  });

  it('the lines of a CSV as people: a header skipped, blank lines skipped, a line without a name and an address left out', () => {
    expect(peopleOf('name,email,phone\nRose Awiti,rose@example.com,+254 700 000 000\n\n"John Kariuki",john@example.com\n,nobody@example.com\nNobody,\n')).toEqual([
      { name: 'Rose Awiti', email: 'rose@example.com', phone: '+254 700 000 000' },
      { name: 'John Kariuki', email: 'john@example.com', phone: '' },
    ]);
    expect(peopleOf('')).toEqual([]);
  });
});

describe('Users, for an administrator', () => {
  it('lists the accounts with what they may do and whether they are on; the search and the filters go to the server; the page is said', async () => {
    const { asked } = usersServer();
    renderAt();
    await settled();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Users');
    expect(screen.getByRole('tab', { name: 'Accounts' })).toHaveAttribute('aria-selected', 'true');

    const table = await screen.findByRole('table', { name: say('accounts.caption') });

    expect(within(table).getAllByRole('row')).toHaveLength(5);
    // Someone who asked for an account and waits says so, and is approved from here as on Approvals (until 31 December 2026
    // the page showed them only as on or off, and offered nothing that approved)
    expect(within(table).getByText('Joe Wafula').closest('tr')).toHaveTextContent(say('state.pending'));
    expect(within(table).getByText('Joe Wafula').closest('tr')).toHaveTextContent(say('accounts.approve'));
    expect(within(table).getByText('John Kariuki').closest('tr')).toHaveTextContent('+254 700 000 001');
    expect(within(table).getByText('Mary Wanjiku').closest('tr')).toHaveTextContent('Editor · QA lead');
    expect(within(table).getByText('Switched off')).toBeInTheDocument();
    expect(within(table).getByText('You')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('45 accounts');

    // Nobody switches their own account off or removes it: the server would refuse, the page does not offer
    const mine = within(table).getByText('You').closest('tr');

    expect(within(mine).getByRole('button', { name: say('accounts.switchOff') })).toBeDisabled();
    expect(within(mine).getByRole('button', { name: say('accounts.remove') })).toBeDisabled();

    expect(screen.getByText(say('accounts.page', { page: 1, pages: 3 }))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: say('accounts.next') }));

    await waitFor(() => expect(asked.filter((call) => call.url === '/users' && call.method === 'get').at(-1).params).toEqual({ page: 2 }));

    fireEvent.change(screen.getByLabelText(say('accounts.search.label')), { target: { value: 'rose' } });
    fireEvent.change(screen.getByLabelText(say('accounts.roleFilter')), { target: { value: 'editor' } });
    fireEvent.change(screen.getByLabelText(say('standing.label')), { target: { value: 'inactive' } });

    await waitFor(() => expect(asked.filter((call) => call.url === '/users' && call.method === 'get').at(-1).params).toEqual({ search: 'rose', role: 'editor', status: 'inactive', page: 1 }));
  });

  it('an account is added in a dialog that asks for a password to start with, says what the server refuses where the field is, and the list is read again', async () => {
    const { asked } = usersServer({ onRequest: (call) => (call.url === '/users' && call.method === 'post' && call.body.email === 'mary@example.com' ? { status: 422, data: { message: 'The email has already been taken.', errors: { email: ['The email has already been taken.'] } } } : null) });
    renderAt();
    await settled();

    fireEvent.click(screen.getByRole('button', { name: say('accounts.add') }));
    const dialog = await screen.findByRole('dialog', { name: say('form.addTitle') });

    fireEvent.change(within(dialog).getByLabelText(say('form.name')), { target: { value: 'Peter Ouma' } });
    fireEvent.change(within(dialog).getByLabelText(say('form.email')), { target: { value: 'mary@example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText(say('form.needPassword'))).toBeInTheDocument();
    expect(asked.some((call) => call.url === '/users' && call.method === 'post')).toBe(false);

    fireEvent.change(within(dialog).getByLabelText(say('form.password')), { target: { value: 'short' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));
    expect(await within(dialog).findByText(say('form.shortPassword'))).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(say('form.password')), { target: { value: 'a-password-to-start' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    expect(await within(dialog).findByText('The email has already been taken.')).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(say('form.email')), { target: { value: 'peter@example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: say('form.save') }));

    // The last attempt is the one that went through; the ones before were refused
    await waitFor(() => expect(asked.filter((call) => call.url === '/users' && call.method === 'post').at(-1)?.body).toEqual({ name: 'Peter Ouma', email: 'peter@example.com', phone: '', roles: ['editor'], is_active: true, password: 'a-password-to-start' }));
    expect(await screen.findByText(say('form.saved', { name: 'Peter Ouma' }))).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(within(screen.getByRole('table', { name: say('accounts.caption') })).getByText('Peter Ouma')).toBeInTheDocument());
  });

  it('changing an account keeps every role it has: a person with two keeps both, and one more can be ticked; no role at all is said before the server is asked', async () => {
    const { asked } = usersServer();
    renderAt();
    await settled();

    const table = await screen.findByRole('table', { name: say('accounts.caption') });

    fireEvent.click(within(within(table).getByText('Mary Wanjiku').closest('tr')).getByRole('button', { name: say('accounts.edit') }));
    const dialog = await screen.findByRole('dialog', { name: say('form.editTitle', { name: 'Mary Wanjiku' }) });
    const group = within(dialog).getByRole('group', { name: say('form.role') });

    expect(within(group).getByRole('checkbox', { name: 'Editor' })).toBeChecked();
    expect(within(group).getByRole('checkbox', { name: 'QA lead' })).toBeChecked();
    expect(within(group).getByRole('checkbox', { name: 'Backup' })).not.toBeChecked();

    // The way out is said in words, never as the name it is kept under
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    fireEvent.click(within(within(await screen.findByRole('table', { name: say('accounts.caption') })).getByText('Mary Wanjiku').closest('tr')).getByRole('button', { name: say('accounts.edit') }));
    const open = await screen.findByRole('dialog', { name: say('form.editTitle', { name: 'Mary Wanjiku' }) });
    const roles = within(open).getByRole('group', { name: say('form.role') });

    // The password is kept unless a new one is typed
    expect(within(open).queryByLabelText(say('form.password'))).not.toBeInTheDocument();

    fireEvent.change(within(open).getByLabelText(say('form.phone')), { target: { value: '+254 700 000 052' } });
    fireEvent.click(within(roles).getByRole('checkbox', { name: 'Backup' }));
    fireEvent.click(within(open).getByRole('button', { name: say('form.saveEdit') }));

    await waitFor(() => expect(asked.filter((call) => call.method === 'put' && call.url === '/users/52').at(-1)?.body).toEqual({ name: 'Mary Wanjiku', email: 'mary@example.com', phone: '+254 700 000 052', roles: ['editor', 'qa-lead', 'backup'], is_active: true }));
    expect(await screen.findByText(say('form.savedEdit', { name: 'Mary Wanjiku' }))).toBeInTheDocument();

    // Unticking every role is said in the group, and nothing is sent
    fireEvent.click(within(within(await screen.findByRole('table', { name: say('accounts.caption') })).getByText('Mary Wanjiku').closest('tr')).getByRole('button', { name: say('accounts.edit') }));
    const again = await screen.findByRole('dialog', { name: say('form.editTitle', { name: 'Mary Wanjiku' }) });
    const boxes = within(again).getAllByRole('checkbox');

    boxes.filter((box) => box.checked).forEach((box) => fireEvent.click(box));
    fireEvent.click(within(again).getByRole('button', { name: say('form.saveEdit') }));

    expect(await within(again).findByText(say('form.needRole'))).toBeInTheDocument();
    expect(asked.filter((call) => call.method === 'put')).toHaveLength(1);
  });

  it('someone waiting for an account is approved from here, into a group of the meeting, as on Approvals', async () => {
    const { asked } = usersServer({ onRequest: (call) => (/\/events\/active$/.test(call.url) ? { status: 200, data: { event: { id: 7, name: 'Nairobi 2026' } } } : null) });
    renderAt();
    await settled();

    const table = await screen.findByRole('table', { name: say('accounts.caption') });

    // Only the waiting one is offered approval; the others are switched on or off as before
    expect(within(table).getAllByRole('button', { name: say('accounts.approve') })).toHaveLength(1);

    const joe = within(table).getByText('Joe Wafula').closest('tr');

    expect(within(joe).queryByRole('button', { name: say('accounts.switchOff') })).not.toBeInTheDocument();

    fireEvent.click(within(joe).getByRole('button', { name: say('accounts.approve') }));
    const dialog = await screen.findByRole('dialog', { name: approvalsSay('approve.title', { name: 'Joe Wafula' }) });

    // The groups are the meeting's, with the name they go by on Approvals
    expect(await within(dialog).findByRole('option', { name: 'G-01 · East' })).toBeInTheDocument();
    expect(within(dialog).getByRole('option', { name: 'G-01 · East' })).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/^Group/), { target: { value: '3' } });
    fireEvent.click(within(dialog).getByRole('button', { name: approvalsSay('approve.confirm') }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(asked.find((call) => /\/registrations\/50\/approve$/.test(call.url)).body).toEqual({ group_id: 3, notes: null });
    // Said as Approvals says it, without the claim of a letter that the server has no mail for
    expect(screen.getByText(approvalsSay('approve.doneNotMailed', { name: 'Joe Wafula', group: 'East' }))).toBeInTheDocument();
    // Read again: no longer waiting, so approved, an editor
    await waitFor(() => expect(within(table).queryByRole('button', { name: say('accounts.approve') })).not.toBeInTheDocument());
    expect(within(table).getByText('Joe Wafula').closest('tr')).toHaveTextContent('Editor');
  });

  it('switching an account off asks first, and the server’s refusal of one’s own is said in the dialog', async () => {
    const { asked } = usersServer();
    renderAt();
    await settled();

    const table = await screen.findByRole('table', { name: say('accounts.caption') });

    // John is switched off already: the button says switch on
    fireEvent.click(within(within(table).getByText('John Kariuki').closest('tr')).getByRole('button', { name: say('accounts.switchOn') }));
    const onDialog = await screen.findByRole('dialog', { name: say('switchOn.title', { name: 'John Kariuki' }) });

    fireEvent.click(within(onDialog).getByRole('button', { name: say('switchOn.confirm') }));
    await waitFor(() => expect(asked.some((call) => call.url === '/users/51/toggle-status')).toBe(true));
    expect(await screen.findByText(say('switchOn.done', { name: 'John Kariuki' }))).toBeInTheDocument();

    await waitFor(() => expect(within(within(screen.getByRole('table', { name: say('accounts.caption') })).getByText('Mary Wanjiku').closest('tr')).getByRole('button', { name: say('accounts.switchOff') })).toBeInTheDocument());

    // An account the server refuses: said where the person is, and the dialog stays
    usersServer({ onRequest: (call) => (/toggle-status$/.test(call.url) ? { status: 422, data: { message: 'Cannot deactivate your own account' } } : null) });
    cleanup();
    renderAt();
    await settled();
    const again = await screen.findByRole('table', { name: say('accounts.caption') });

    fireEvent.click(within(within(again).getByText('Mary Wanjiku').closest('tr')).getByRole('button', { name: say('accounts.switchOff') }));
    const offDialog = await screen.findByRole('dialog', { name: say('switchOff.title', { name: 'Mary Wanjiku' }) });

    expect(within(offDialog).getByText(/From then on Mary Wanjiku cannot sign in/)).toBeInTheDocument();
    fireEvent.click(within(offDialog).getByRole('button', { name: say('switchOff.confirm') }));

    expect(await within(offDialog).findByText('Cannot deactivate your own account')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('removing an account asks first with what it means', async () => {
    const { asked } = usersServer();
    renderAt();
    await settled();

    const table = await screen.findByRole('table', { name: say('accounts.caption') });

    fireEvent.click(within(within(table).getByText('Mary Wanjiku').closest('tr')).getByRole('button', { name: say('accounts.remove') }));
    const dialog = await screen.findByRole('dialog', { name: say('remove.title', { name: 'Mary Wanjiku' }) });

    expect(within(dialog).getByText(/its name stays on the clips it named/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: say('remove.confirm') }));

    await waitFor(() => expect(asked.some((call) => call.method === 'delete' && call.url === '/users/52')).toBe(true));
    expect(await screen.findByText(say('remove.done', { name: 'Mary Wanjiku' }))).toBeInTheDocument();
    await waitFor(() => expect(within(screen.getByRole('table', { name: say('accounts.caption') })).queryByText('Mary Wanjiku')).not.toBeInTheDocument());
  });

  it('an invitation link is made with the role, the group, the uses and the days; it is shown to be copied, listed while it works, and can be stopped', async () => {
    const { asked } = usersServer();
    const writeText = vi.fn(async () => {});

    Object.assign(navigator, { clipboard: { writeText } });
    renderAt();
    await settled();

    fireEvent.click(screen.getByRole('tab', { name: 'Invitations' }));

    fireEvent.change(screen.getByLabelText(say('invitations.role')), { target: { value: 'qa' } });
    fireEvent.change(screen.getByLabelText(say('invitations.group')), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText(say('invitations.uses')), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText(say('invitations.days')), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: say('invitations.make') }));

    await waitFor(() => expect(asked.find((call) => call.url === '/users/invitations' && call.method === 'post')?.body).toEqual({ role: 'qa', group_id: '3', max_uses: 25, expires_days: 2 }));

    const link = await screen.findByLabelText(say('invitations.linkLabel'));

    expect(link).toHaveValue('https://gate1.local/dashboard/register?token=tok-00000000000000000000000000000008');

    fireEvent.click(screen.getAllByRole('button', { name: say('invitations.copy') })[0]);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://gate1.local/dashboard/register?token=tok-00000000000000000000000000000008'));
    expect(await screen.findByText(say('invitations.copied'))).toBeInTheDocument();

    const list = screen.getByRole('table', { name: say('invitations.listCaption') });
    const row = within(list).getByText('4 of 10 used').closest('tr');

    expect(within(row).getByText('East')).toBeInTheDocument();
    expect(within(row).getByText(say('invitations.stillWorks'))).toBeInTheDocument();

    fireEvent.click(within(row).getByRole('button', { name: say('invitations.revoke') }));
    const dialog = await screen.findByRole('dialog', { name: say('invitations.revokeTitle') });

    fireEvent.click(within(dialog).getByRole('button', { name: say('invitations.revokeConfirm') }));

    await waitFor(() => expect(asked.some((call) => call.method === 'delete' && call.url === '/users/invitations/7')).toBe(true));
    expect(await screen.findByText(say('invitations.revoked'))).toBeInTheDocument();
  });

  it('many at once: the lines are read as people and sent with the role and the group; what became of them is said, with each password to start with, once', async () => {
    const { asked } = usersServer();
    renderAt();
    await settled();

    fireEvent.click(screen.getByRole('tab', { name: 'Many at once' }));

    expect(screen.getByRole('button', { name: say('many.bring') })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(say('many.csv.label')), { target: { value: 'just words' } });
    fireEvent.click(screen.getByRole('button', { name: say('many.template') }));

    expect(screen.getByLabelText(say('many.csv.label'))).toHaveValue(say('many.templateText'));
    expect(screen.getByRole('button', { name: say('many.bring') })).toBeEnabled();

    fireEvent.change(screen.getByLabelText(say('many.role')), { target: { value: 'editor' } });
    fireEvent.change(screen.getByLabelText(say('many.group')), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: say('many.bring') }));

    await waitFor(() => expect(asked.find((call) => call.url === '/users/bulk-import')?.body).toEqual({ users: [{ name: 'Rose Awiti', email: 'rose@example.com', phone: '+254 700 000 000' }], role: 'editor', group_id: '4', send_invitations: false }));

    // Said once as a toast and once over what became of the lines
    expect(await screen.findAllByText(say('many.result.summary', { created: 1, skipped: 1, errors: 0 }))).toHaveLength(2);
    expect(screen.getByText('start-pass-1')).toBeInTheDocument();
    expect(screen.getByText(/Shown once/)).toBeInTheDocument();
    // A line skipped is said once, in the page's words; the server's reason for it is the same thing said again
    expect(screen.getByText(say('many.result.already'))).toBeInTheDocument();
    expect(screen.queryByText(/Email already exists/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(say('many.csv.label'))).toHaveValue('');
  });
});

describe('Users, for a manager who is not an administrator', () => {
  it('a group leader has invitations and many at once for editors only, and is never asked for the list of accounts', async () => {
    const { asked } = usersServer({ who: { ...ADMIN, id: 60, name: 'Leader', roles: ['group-leader'] } });
    renderAt();
    await settled();

    expect(screen.queryByRole('tab', { name: 'Accounts' })).not.toBeInTheDocument();
    expect(screen.getByText(say('lead.manager'))).toBeInTheDocument();
    expect(asked.some((call) => call.url === '/users' && call.method === 'get')).toBe(false);

    fireEvent.change(screen.getByLabelText(say('invitations.role')), { target: { value: 'editor' } });
    const options = within(screen.getByLabelText(say('invitations.role'))).getAllByRole('option').map((one) => one.textContent);

    expect(options).toEqual(['Editor']);

    fireEvent.click(screen.getByRole('tab', { name: 'Many at once' }));

    expect(within(screen.getByLabelText(say('many.role'))).getAllByRole('option').map((one) => one.textContent)).toEqual(['Editor']);
  });

  // Found on a real server on 31 December 2026: the server refuses the groups to a QA lead and a backup lead, and the page had read them for every manager
  it('a QA lead and a backup lead, refused the groups, still make an invitation and add many at once, for no group in particular', async () => {
    const { asked } = usersServer({ who: { ...ADMIN, id: 61, name: 'Sam QA', roles: ['qa-lead'] }, onRequest: (call) => (call.url === '/groups' ? { status: 403, data: { error: 'Unauthorized. Required roles: admin, team-lead, group-leader' } } : null) });
    renderAt();
    await settled();

    expect(screen.queryByText(say('loadFailed'))).not.toBeInTheDocument();
    expect(screen.getByText(say('lead.manager'))).toBeInTheDocument();
    expect(asked.filter((call) => call.url === '/groups')).toHaveLength(1);

    fireEvent.click(screen.getByRole('tab', { name: 'Invitations' }));
    expect(within(screen.getByLabelText(say('invitations.role'))).getAllByRole('option').map((one) => one.textContent)).toEqual(['QA']);
    expect(screen.queryByLabelText(say('invitations.group'))).not.toBeInTheDocument();
    // The lead does not speak of a group that cannot be chosen
    expect(screen.getByText(say('invitations.leadNoGroup'))).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(say('invitations.role')), { target: { value: 'qa' } });
    fireEvent.click(screen.getByRole('button', { name: say('invitations.make') }));

    await waitFor(() => expect(asked.find((call) => call.url === '/users/invitations' && call.method === 'post')?.body).toMatchObject({ role: 'qa', group_id: null }));
    expect(await screen.findByLabelText(say('invitations.linkLabel'))).toBeInTheDocument();
    noRawWords();

    fireEvent.click(screen.getByRole('tab', { name: 'Many at once' }));
    expect(screen.queryByLabelText(say('many.group'))).not.toBeInTheDocument();
    expect(screen.getByText(say('many.leadNoGroup'))).toBeInTheDocument();
    expect(within(screen.getByLabelText(say('many.role'))).getAllByRole('option').map((one) => one.textContent)).toEqual(['QA']);
  });

  it('when what is needed cannot be read, it is said in the page’s words with the way to read again, and reading again works', async () => {
    let tries = 0;
    usersServer({ onRequest: (call) => (call.url === '/users/roles' && ++tries === 1 ? { status: 500, data: { message: 'Server Error' } } : null) });
    renderAt();

    expect(await screen.findByRole('alert')).toHaveTextContent(say('loadFailed'));
    expect(screen.queryByText('Server Error')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(say('invitations.role'))).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: say('readAgain') }));

    expect(await screen.findByLabelText(say('invitations.role'))).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

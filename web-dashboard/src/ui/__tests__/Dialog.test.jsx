import React, { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dialog } from '../Dialog';

function AskToClear() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Clear SD-014</button>
      <Dialog
        open={open}
        title="Clear SD-014?"
        onClose={() => setOpen(false)}
        actions={[
          { label: 'Keep clips', onClick: () => setOpen(false) },
          { label: 'Clear card', variant: 'danger', onClick: () => setOpen(false), primary: true },
        ]}
      >
        The 10 copied clips stay on this computer and on the server.
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  it('says the decision in the title, what happens in the body, and names each outcome', async () => {
    render(<AskToClear />);
    await userEvent.click(screen.getByRole('button', { name: 'Clear SD-014' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAccessibleName('Clear SD-014?');
    expect(dialog).toHaveTextContent('The 10 copied clips stay on this computer and on the server.');
    expect(screen.getByRole('button', { name: 'Clear card' }).className).toContain('bg-danger');
    expect(dialog).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Clear card' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Clear SD-014' })).toHaveFocus();
  });

  it('keeps the focus inside, and closes on Escape', async () => {
    const onClose = vi.fn();
    render(
      <Dialog open title="Leave this clip?" onClose={onClose} actions={[{ label: 'Leave' }, { label: 'Stay' }]}>
        The name you typed is kept as a draft.
      </Dialog>,
    );

    const first = screen.getByRole('button', { name: 'Close' });
    const last = screen.getByRole('button', { name: 'Stay' });

    first.focus();
    await userEvent.tab({ shift: true });
    expect(last).toHaveFocus();

    await userEvent.tab();
    expect(first).toHaveFocus();

    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('a tall body scrolls inside the dialog, and its outcomes stay in view', () => {
    render(
      <Dialog open title="A clip" actions={[{ label: 'Report' }]}>
        <p>{'A long fact. '.repeat(500)}</p>
      </Dialog>,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('max-h-[calc(100dvh-3rem)]');
    expect(dialog.className).toContain('flex-col');

    const body = screen.getByText(/A long fact\./).closest('div.overflow-y-auto');
    expect(body).not.toBeNull();
    expect(body.className).toContain('min-h-0');
    expect(screen.getByRole('button', { name: 'Report' }).parentElement.className).toContain('shrink-0');
  });

  it('an action can wait until it may be chosen', () => {
    const onClick = vi.fn();
    render(
      <Dialog open title="Set this clip aside?" actions={[{ label: 'Keep working' }, { label: 'Set aside', variant: 'primary', disabled: true, onClick }]}>
        The reason is kept with the clip.
      </Dialog>,
    );

    expect(screen.getByRole('button', { name: 'Set aside' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Keep working' })).toBeEnabled();
  });
});

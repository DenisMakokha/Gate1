import React from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import help from '../../messages/help';
import Help from '../Help';

const questions = help.categories.flatMap((category) => category.questions);
const search = () => screen.getByLabelText('Find an answer');

describe('Help', () => {
  it('says how Gate 1 works in questions grouped by topic, every one of them closed until asked', () => {
    render(<Help />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Help');
    expect(screen.getByRole('status')).toHaveTextContent(`${questions.length} answers`);

    for (const category of help.categories) {
      const section = screen.getByRole('heading', { level: 2, name: category.name }).closest('section');

      for (const question of category.questions) {
        expect(within(section).getByText(question.q)).toBeInTheDocument();
      }
    }

    // Every question is closed until it is asked, its answer in the page under it
    for (const question of questions) {
      const details = screen.getByText(question.q).closest('details');

      expect(details).not.toHaveAttribute('open');
      expect(within(details).getByText(question.a)).toBeInTheDocument();
    }
  });

  it('an answer opens on its question and closes again', () => {
    render(<Help />);

    const details = screen.getByText(questions[0].q).closest('details');

    fireEvent.click(screen.getByText(questions[0].q));
    expect(details).toHaveAttribute('open');

    fireEvent.click(screen.getByText(questions[0].q));
    expect(details).not.toHaveAttribute('open');
  });

  it('the search keeps the questions and answers with every word typed, counts what is left, and says when nothing is', () => {
    render(<Help />);

    fireEvent.change(search(), { target: { value: 'disk lost' } });

    const left = questions.filter((question) => `${question.q} ${question.a}`.toLowerCase().includes('disk') && `${question.q} ${question.a}`.toLowerCase().includes('lost'));

    expect(left.length).toBeGreaterThan(0);
    expect(screen.getByRole('status')).toHaveTextContent(left.length === 1 ? '1 answer' : `${left.length} answers`);
    expect(screen.queryByText(questions[0].q)).not.toBeInTheDocument();

    fireEvent.change(search(), { target: { value: 'zzz-nothing' } });
    expect(screen.getByText('No answer has that word')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('0 answers');
    expect(screen.queryByText(questions[0].q)).not.toBeInTheDocument();

    fireEvent.change(search(), { target: { value: '' } });
    expect(screen.getByRole('status')).toHaveTextContent(`${questions.length} answers`);
  });

  it('names the manuals by role and where to ask next', () => {
    render(<Help />);

    const guides = screen.getByRole('heading', { level: 2, name: 'The manuals' }).closest('section');

    for (const guide of help.guides.items) {
      expect(within(guides).getByText(guide.title)).toBeInTheDocument();
    }

    expect(screen.getByText('Still stuck?')).toBeInTheDocument();
  });

  it('every answer says what the server does, not what the old page said: no format list, no assigned cameras', () => {
    const all = questions.map((question) => question.a).join(' ');

    expect(all).not.toMatch(/\b(MOV|AVI|RAW|JPG|PNG)\b/);
    expect(all).not.toMatch(/assigned cameras|sync the files/i);
    expect(all).toMatch(/only when every clip on it is safe on your computer and the server agrees/i);
    expect(all).toMatch(/a second administrator approves, never the same person/i);
  });
});

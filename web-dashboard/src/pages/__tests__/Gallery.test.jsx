import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import Gallery, { gallerySections } from '../Gallery';
import { kit } from '../../ui';

// UX-9: the Gallery shows every component in every state, and a test fails when one is missing
describe('Gallery', () => {
  it('has a section for every component of the kit, and nothing else', () => {
    expect(gallerySections.map((section) => section.name).sort()).toEqual(Object.keys(kit).sort());
  });

  it('names states for each, and shows an example of each state', () => {
    render(<Gallery />);

    for (const section of gallerySections) {
      expect(section.states.length, section.name).toBeGreaterThan(0);
      expect(Object.keys(section.examples).sort(), section.name).toEqual([...section.states].sort());

      const heading = screen.getByRole('heading', { name: section.name });
      const region = heading.closest('section');

      for (const state of section.states) {
        expect(within(region).getByText(state, { selector: 'figcaption' }), `${section.name}: ${state}`).toBeInTheDocument();
      }
    }
  });

  it('renders every example without throwing', () => {
    const { container } = render(<Gallery />);
    expect(container.querySelectorAll('figure')).toHaveLength(gallerySections.reduce((sum, section) => sum + section.states.length, 0));
  });
});

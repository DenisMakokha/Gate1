import React from 'react';

/** A line of the facts of one thing: what it is about, and what it says */
export const Fact = ({ label, children }) => (
  <>
    <dt className="text-label text-ink-secondary">{label}</dt>
    <dd className="min-w-0 break-words text-body text-ink">{children}</dd>
  </>
);

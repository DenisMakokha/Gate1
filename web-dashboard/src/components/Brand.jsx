import React from 'react';
import { Link } from 'react-router-dom';
import { t } from '../ui';

/** The mark and the name, as every screen's header shows them. `link` makes it the way to Home. */
export function Brand({ link = true, caption = true }) {
  const mark = (
    <>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-primary text-label text-surface" aria-hidden="true">G1</span>
      <span className="leading-tight">
        <span className="block text-label text-ink">{t('nav.product')}</span>
        {caption && <span className="block text-caption text-ink-muted">{t('nav.brandCaption')}</span>}
      </span>
    </>
  );

  if (!link) {
    return <div className="flex items-center gap-2.5">{mark}</div>;
  }

  return <Link to="/" className="flex items-center gap-2.5">{mark}</Link>;
}

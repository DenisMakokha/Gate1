// Sizes and times as a person reads them on a small window: never a raw byte count, never a
// false precision. 58.3 GB, 812 MB, 86 MB a second, about 10 minutes.

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const KB = 1024;

/** 58.3 GB · 4.50 GB · 86 MB · 1.0 MB · 96 KB · 0 B, with never a decimal a person does not need. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 10 * GB) return `${(bytes / GB).toFixed(1)} GB`;
  if (bytes >= GB) return `${(bytes / GB).toFixed(2)} GB`;
  if (bytes >= 10 * MB) return `${Math.round(bytes / MB)} MB`;
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)} MB`;
  if (bytes >= KB) return `${Math.round(bytes / KB)} KB`;

  return `${Math.round(bytes)} B`;
}

/** A rate in bytes a second, as "86 MB": for "{rate} a second". */
export function formatRate(bytesPerSecond: number | null | undefined): string | null {
  return bytesPerSecond && bytesPerSecond > 0 ? formatBytes(bytesPerSecond) : null;
}

/** About how long: under a minute · about 2 minutes · about 10 minutes · about 1 hour 10 minutes. Never more precise than a person needs. */
export function formatDuration(seconds: number | null | undefined): string | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 50) return 'under a minute';

  const minutes = Math.round(seconds / 60);

  if (minutes < 60) return `about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  return `about ${hours} ${hours === 1 ? 'hour' : 'hours'}${rest ? ` ${rest} min` : ''}`;
}

/** What is left of a copy, from its own measured rate; nothing until there is a rate to go by. */
export function timeLeft(bytesDone: number, bytesTotal: number, bytesPerSecond: number | null): number | null {
  if (!bytesPerSecond || bytesPerSecond <= 0 || bytesTotal <= bytesDone) return null;

  return (bytesTotal - bytesDone) / bytesPerSecond;
}

/** The last part of a path on a card: FILE0001.MP4 of DCIM/100MEDIA/FILE0001.MP4 */
export function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

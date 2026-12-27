/** Class names joined, skipping the ones that are not there */
export function cx(...parts) {
  return parts.filter(Boolean).join(' ');
}

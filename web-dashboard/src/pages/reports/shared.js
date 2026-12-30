import reports from '../../messages/reports';
import { words } from '../../messages';

const say = words(reports);

/** The downloads by the server's name for each, and the file each is saved as */
export const DOWNLOADS = {
  clips: { slug: 'clips' },
  issues: { slug: 'issues' },
  cases: { slug: 'healing-cases' },
  record: { slug: 'the-record' },
  editors: { slug: 'editors' },
  backups: { slug: 'the-second-copy' },
};

export { say };

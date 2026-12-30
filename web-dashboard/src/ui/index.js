// The kit: both surfaces are built from this and nothing else
// (docs/upgrade/08-design-system-and-ux.md, section 5). Each component has a rendering test
// in __tests__, and the Gallery page (pages/Gallery.jsx) shows each in every state.
export { Button } from './Button';
export { Field, TextInput, TextArea, inputClass } from './Field';
export { Select } from './Select';
export { StatusPill } from './StatusPill';
export { Count, useAnimatedNumber } from './Count';
export { Progress } from './Progress';
export { Banner } from './Banner';
export { Toast, ToastProvider, useToast, TOAST_MS } from './Toast';
export { EmptyState } from './EmptyState';
export { DataTable } from './DataTable';
export { Board, BoardCard, sortForBoard } from './Board';
export { Checkbox } from './Checkbox';
export { RadioGroup } from './RadioGroup';
export { Dialog } from './Dialog';
export { Stepper } from './Stepper';
import { Tabs } from './Tabs';
export { Tabs } from './Tabs';
export { Skeleton, Loading } from './Skeleton';
export { Timestamp } from './Timestamp';
export { InlineNotice } from './InlineNotice';
export { cx } from './cx';
export { calendarDay, formatCount, formatBytes, parseDate, percent, relativeTime, timeOfDay, timeUntil, absoluteTime } from './format';
export { t } from '../messages';

/** The components of section 5, by name: the Gallery must show every one of them */
import { Button } from './Button';
import { Field } from './Field';
import { Select } from './Select';
import { StatusPill } from './StatusPill';
import { Count } from './Count';
import { Progress } from './Progress';
import { Banner } from './Banner';
import { Toast } from './Toast';
import { EmptyState } from './EmptyState';
import { DataTable } from './DataTable';
import { Board } from './Board';
import { Checkbox } from './Checkbox';
import { RadioGroup } from './RadioGroup';
import { Dialog } from './Dialog';
import { Stepper } from './Stepper';
import { Skeleton } from './Skeleton';
import { Timestamp } from './Timestamp';
import { InlineNotice } from './InlineNotice';

export const kit = { Button, Field, Select, StatusPill, Count, Progress, Banner, Toast, EmptyState, DataTable, Board, Checkbox, RadioGroup, Dialog, Stepper, Skeleton, Timestamp, InlineNotice, Tabs };

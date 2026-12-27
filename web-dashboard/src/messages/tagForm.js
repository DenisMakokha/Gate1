// Everything the Tag form page says (docs/upgrade/08-design-system-and-ux.md, section 6): what
// happened, and what to do. The server's own sentences about a template or a list are shown as they are.
export default {
  title: 'Tag form',
  lead: 'The form an editor fills in for every clip. A change here reaches each editor\'s computer within half a minute.',

  required: {
    title: 'What cannot be left empty',
    body: 'An editor cannot save a clip while one of these is empty.',
    full_name: 'Full name',
    full_nameMore: 'Of the person in the clip.',
    age: 'Age',
    ageMore: 'A whole number. Many meetings leave it out.',
    condition: 'Condition',
    region: 'Region',
    consent: 'Consent',
    consentMore: 'Whether the person agreed to be filmed.',
  },

  conditions: {
    title: 'Conditions',
    body: 'What an editor can choose from for the person\'s condition, in this order. With nothing here, the editor types it.',
  },
  regions: {
    title: 'Regions',
    body: 'What an editor can choose from for where the person is from, in this order. With nothing here, the editor types it.',
  },
  discardReasons: {
    title: 'Reasons to set a clip aside',
    body: 'Why an editor can set a clip aside. The reason is kept with the clip and in the audit log.',
  },

  options: {
    shown: 'Shown to the editor',
    saved: 'Saved as',
    savedMore: 'Lower case, and in the clip\'s file name.',
    number: 'Option',
    row: 'Option {number}',
    order: 'Order and removal',
    namePlaceholder: 'What the editor sees',
    savedPlaceholder: 'Made from the name',
    add: 'Add an option',
    remove: 'Remove {label}',
    removeEmpty: 'Remove the empty option',
    up: 'Move {label} up',
    down: 'Move {label} down',
  },

  template: {
    title: 'File name',
    body: 'How a clip is named once its form is saved. Put a field in braces to name the clip by it; the clip\'s tag is what keeps two clips from sharing a name.',
    label: 'Template',
    tokens: 'Fields you can use',
    insert: 'Add {token}',
    example: 'With {name}, {age}, {condition} and {region}, and clip {clip}, the file is',
    exampleEmptyAge: 'With {name}, {condition} and {region}, and no age, the file is',
  },

  save: 'Save changes',
  saving: 'Saving…',
  undo: 'Undo changes',
  saved: 'Tag form saved. Each editor\'s computer hears of it within half a minute.',

  loadFailed: 'The tag form could not be loaded. Nothing can be changed until it is.',
  retry: 'Try again',
  refused: 'The tag form was not saved. Nothing was changed.',
  saveFailed: 'The tag form could not be saved, and nothing was changed. Try again in a moment.',
  unreachable: 'The server could not be reached, and nothing was changed. Check the network and try again.',
};

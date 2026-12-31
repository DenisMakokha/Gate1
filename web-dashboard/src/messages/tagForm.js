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

  fields: {
    title: 'What the fields are called, and how the two with lists are filled',
    body: 'Each field as the editor sees it named. Condition and Region can be typed into, with the list offered as suggestions as the editor types, or chosen from the list alone.',
    label: 'Called on the form',
    labelMore: 'At most 40 characters.',
    kind: 'How it is filled',
    typed: 'Typed into, with the list as suggestions',
    typedMore: 'Any value can be saved. One the list has is spelled as the list spells it.',
    chosen: 'Chosen from the list alone',
    chosenMore: 'Only a value on the list can be saved.',
  },

  conditions: {
    title: 'Conditions',
    body: 'Offered to an editor as the condition is typed, in this order; chosen from alone when the field is set to the list. With nothing here, the editor types it.',
  },
  regions: {
    title: 'Regions',
    body: 'Offered to an editor as the region is typed, in this order; chosen from alone when the field is set to the list. With nothing here, the editor types it.',
  },
  discardReasons: {
    title: 'Reasons to set a clip aside',
    body: 'Why an editor can set a clip aside. The reason is kept with the clip and in the audit log.',
  },

  inUse: {
    title: 'Typed by editors, and on no list',
    body: 'Values saved on clips that the list does not offer. Add one to offer it from now on.',
    add: 'Add {value} to the list',
    carried: '{count} clips',
    carriedOne: '1 clip',
    none: 'Nothing has been typed beyond the list.',
    failed: 'What was typed beyond the list could not be read.',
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

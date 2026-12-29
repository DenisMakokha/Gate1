// Profile: a person's own name, address, phone and password (03, the profile routes)
export default {
  title: 'Your profile',
  lead: 'Your own details and your password. Nothing here touches anyone else.',

  tabs: { label: 'Parts of your profile', details: 'Details', password: 'Password' },

  roles: { label: 'Your roles' },
  account: {
    since: 'On Gate 1 since {day}',
    active: 'Active',
    inactive: 'Switched off',
  },

  details: {
    heading: 'Your details',
    lead: 'The name others see, the address Gate 1 writes to, and a phone number if you want one.',
    name: 'Name',
    email: 'Email address',
    phone: 'Phone',
    phoneHelp: 'Optional. Twenty characters at most.',
    save: 'Save the details',
    saving: 'Saving…',
    saved: 'Your details are saved.',
    refused: 'The details could not be saved.',
    cancel: 'Put back what was there',
  },

  password: {
    heading: 'Your password',
    lead: 'Eight characters at least. After it is changed, you sign in with the new one everywhere.',
    current: 'The password you have now',
    next: 'The new password',
    confirm: 'The new password, again',
    show: 'Show the passwords',
    hide: 'Hide the passwords',
    change: 'Change the password',
    changing: 'Changing…',
    changed: 'Your password is changed.',
    mismatch: 'The new password and its confirmation do not match.',
    tooShort: 'The new password has fewer than eight characters.',
    refused: 'The password could not be changed.',
  },
};

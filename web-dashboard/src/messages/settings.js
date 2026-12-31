// Settings: the server's own, every part of it (03, the settings routes; the registry App\Support\Settings says what each setting is).
// An administrator's page.
export default {
  title: 'Settings',
  lead: 'The server’s own, every part of it: its name, how clips travel in, what the computers are told, what people are shown, what is kept and for how long, and the mail it sends through.',

  tabs: { label: 'Parts of Settings', general: 'General', devices: 'Uploads and devices', previews: 'Previews', oversight: 'Oversight', broadcast: 'Broadcast and close-out', backup: 'Backup rounds', keeping: 'Computers and the server', tagForm: 'Tag form', mail: 'Mail' },
  loadFailed: 'The settings could not be read.',
  refresh: 'Read again',

  general: {
    heading: 'General',
    lead: 'What the server calls itself and where its dashboard is. Every change is in the record.',

    appName: 'The name in the server’s mails',
    appNameHelp: 'What the server calls itself when it writes to people.',
    appUrl: 'The dashboard’s address',
    appUrlHelp: 'Leave it empty to keep the one in use: {url}. The links in the server’s mails lead there.',
    appUrlPlaceholder: 'In use: {url}',

    selfRegistration: 'People may ask for their own account',
    selfRegistrationHelp: 'On, the sign-in page’s “Ask for one account” takes a request. Off, only an administrator’s account or an invitation makes one.',

    approval: 'A new account waits for approval',
    approvalHelp: 'On, an account someone asked for waits until an administrator approves it in Approvals. Off, they can sign in at once.',

    save: 'Save the general settings',
    saving: 'Saving…',
    saved: 'The general settings are saved.',
    refused: 'The general settings could not be saved.',
  },

  mail: {
    heading: 'Mail',
    lead: 'The server writes when someone forgets a password, asks for an account, is approved or refused. It sends through this account. Until the server is named, nothing is sent and the server’s log says so.',

    server: 'Mail server',
    serverHelp: 'As the provider names it, for example smtp.example.com.',
    port: 'Port',
    security: 'Security',
    securityTls: 'TLS',
    securitySsl: 'SSL',
    securityNone: 'None',
    username: 'User name',
    usernameHelp: 'The account the server signs in with. Optional.',
    password: 'Password',
    passwordKept: 'A password is kept. Type a new one to change it; leave this empty to keep it.',
    passwordNone: 'Not set yet.',
    fromAddress: 'From address',
    fromAddressHelp: 'What people see as the sender. The address itself must exist with the provider.',
    fromName: 'From name',

    save: 'Save the mail settings',
    saving: 'Saving…',
    saved: 'The mail settings are saved.',
    refused: 'The mail settings could not be saved.',

    testHeading: 'Send a test mail',
    testLead: 'Save first. The server then connects with what was saved and writes to the address you give.',
    testTo: 'Send it to',
    testButton: 'Send the test mail',
    testing: 'Sending…',
    testNeed: 'Say where to send it.',
    testFailed: 'The test mail could not be sent.',
  },

  // The parts made from the registry: each setting's words, by the key the server keeps it under
  parts: {
    devices: {
      heading: 'Uploads and devices',
      lead: 'How clips travel from a computer to the server, what a computer takes in, and how long it may be silent. The computers hear of a change at their next check-in.',
    },
    previews: {
      heading: 'Previews',
      lead: 'A small copy of every clip stored on the server, so that it can be watched from anywhere without the original.',
    },
    oversight: {
      heading: 'Oversight',
      lead: 'How long a card may stay in a computer, when a warning is raised, when it is told again, and the hour of the closing warning.',
    },
    broadcast: {
      heading: 'Broadcast and close-out',
      lead: 'What a person of Broadcast may see of a clip, and whether an open sign-off keeps a meeting from closing.',
    },
    backup: {
      heading: 'Backup rounds',
      lead: 'When the backup team makes its rounds, when an editor is overdue, and when a disk is read back.',
    },
    keeping: {
      heading: 'Computers and the server',
      lead: 'What is taken off the editors’ computers after a meeting, and how long the server keeps a meeting’s clips. The same policy is on the Data protection page.',
    },
    tagForm: {
      heading: 'Tag form',
      lead: 'The form an editor fills for a clip: what it asks, what it offers, and how the file is named from the answers.',
    },
  },

  fields: {
    'upload.slots': { label: 'Uploads at once on the server', help: 'How many clips may be uploaded at the same time by everyone together.' },
    'upload.chunk_mb': { label: 'Size of a piece', help: 'A clip travels in pieces of this many megabytes. Smaller pieces are kinder to a poor network.' },
    'upload.per_editor_mb_s': { label: 'Fastest upload from one computer', help: 'In megabytes a second. 0 is no limit.' },
    'upload.parallel_per_editor': { label: 'Uploads at once from one computer', help: 'How many clips one computer sends at the same time, never more than the server allows altogether.' },
    'ingest.extensions': { label: 'Endings counted as clips', help: 'Files with these endings are brought in. Without dots, separated by commas.', placeholder: 'mp4, mov' },
    'ingest.sidecars': { label: 'Endings brought along', help: 'Files with these endings are copied with a clip of the same name and cleared with it. Without dots, separated by commas.', placeholder: 'jpg, thm' },
    'oversight.stale_after_seconds': { label: 'Out of touch after', help: 'A computer that has sent no sign of life for this long is shown as away.' },
    'devices.auto_approve': { label: 'Let a computer in at once', help: 'On, a computer joins as soon as its person is allowed in. Off, an administrator lets it in on the Devices page.' },
    'clear_card.enabled': { label: 'Offer clearing a card', help: 'On, the app offers to clear a card once every file on it is verified elsewhere. Off, nobody is offered it anywhere.' },

    'proxy.enabled': { label: 'Make a preview of every clip', help: 'A small copy of each clip as it is stored. Off, clips are watched from the editor’s computer alone.' },
    'proxy.height': { label: 'Height of a preview', help: 'A clip that is lower stays as it is.' },
    'proxy.preset': { label: 'How hard the server works on a preview', help: 'The faster settings make a preview sooner and a little larger; the slower ones the other way round.' },

    'cards.return_target_minutes': { label: 'A card’s time in a computer', help: 'How long a card may stay in an editor’s computer after it is copied before the camera is waiting.' },
    'escalation.sla_minutes': { label: 'Before a warning is raised', help: 'After this long a warning still true is raised a level and the next role up is told.' },
    'oversight.renotify_minutes': { label: 'Before it is told again', help: 'How long before something still true is told again.' },
    'oversight.close_warning_time': { label: 'The hour of the closing warning', help: 'From this hour of the meeting’s last day, an editor with clips still to name is told.' },

    'broadcast.visible_fields': { label: 'What Broadcast may see', help: 'The fields a person of Broadcast sees of a clip, in the order shown. The code is always there: it is how a clip is asked for.' },
    'closeout.block_close': { label: 'An open sign-off keeps the meeting from closing', help: 'On, a meeting cannot be closed while a sign-off is still open.' },

    'backup.round_times': { label: 'The hours of the rounds', help: 'Times of day separated by commas, as 13:00,18:00.', placeholder: '13:00,18:00' },
    'backup.every_hours': { label: 'Overdue after', help: 'An editor with new clips and no backup for this long is shown as overdue.' },
    'backup.verify_every_days': { label: 'Read a disk back after', help: 'A disk is read back, file by file, when it is plugged in after this many days.' },

    'cleanup.enabled': { label: 'Clean the computers', help: 'On, copies are taken off the editors’ computers as the three settings below say. Off, nothing is ever taken off a computer.' },
    'cleanup.trash_after_days': { label: 'To the trash after', help: 'Days after the meeting closed before a copy goes to the trash.' },
    'cleanup.purge_after_days': { label: 'Gone after', help: 'Days a copy stays in the trash before it is purged.' },
    'cleanup.unkept': { label: 'Clean what nobody kept too', help: 'On, clips set aside, and those still unnamed when the meeting closed, are cleaned with the rest.' },
    'retention.archive_after_days': { label: 'Keep a meeting’s clips on the server for', help: 'Days after the meeting closed before its clips are archived.' },
  },

  choices: {
    'proxy.preset': { ultrafast: 'Ultrafast', superfast: 'Superfast', veryfast: 'Very fast', faster: 'Faster', fast: 'Fast', medium: 'Slow and careful', slow: 'Slowest and smallest' },
    smtp_encryption: { tls: 'TLS', ssl: 'SSL', none: 'None' },
  },

  broadcastFields: { full_name: 'The name', age: 'The age', condition: 'The condition', region: 'The region', event: 'The meeting', date: 'The day', clip_tag: 'The code (always shown)' },

  part: {
    default: 'Not set yet: {value} is used until you save it.',
    save: 'Save this part',
    saving: 'Saving…',
    saved: 'Saved.',
    savedDevices: 'The computers are told at their next check-in.',
    refused: 'This part could not be saved.',
    refusedRules: {
      range: '{field} is a whole number from {min} to {max}.',
      switch: '{field} is on or off.',
      text: '{field} is a line of text.',
      time: '{field} is a time of day, as 16:00.',
      list: '{field} is a list of words separated by commas, as mp4, mov.',
      choice: 'Choose one of the list for {field}.',
      fields: '{field} names fields from the list alone.',
    },
    openTagForm: 'Open the Tag form page',
  },

  cancel: 'Cancel',
};

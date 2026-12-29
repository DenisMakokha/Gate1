// Settings: what the server is called, where the dashboard is, how accounts begin, and the mail it sends (03, the settings routes).
// An administrator's page.
export default {
  title: 'Settings',
  lead: 'The server’s own: its name in mails, where the dashboard is, how an account begins, and the mail it sends through.',

  tabs: { label: 'Parts of Settings', general: 'General', mail: 'Mail' },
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
    lead: 'The server writes when someone forgets a password, asks for an account, is approved or refused, or is invited by mail. It sends through this account. Until the server is named, nothing is sent and the server’s log says so.',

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

  cancel: 'Cancel',
};

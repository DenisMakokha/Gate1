/* The welcome page and the installers page. Everything here comes from this server itself, and each
   part reads what it needs and says so in words when something is not there yet, so that nothing on
   either page is a dead end. The page says which it is in <body data-page="welcome"|"installers">. */
(function () {
  'use strict';

  var byId = function (id) { return document.getElementById(id); };
  var text = function (id, value) { var el = byId(id); if (el) el.textContent = value; };
  var show = function (id, on) { var el = byId(id); if (el) el.hidden = !on; };

  function readText(url, fallback, after) {
    return fetch(url, { cache: 'no-store' })
      .then(function (response) { return response.ok ? response.text() : Promise.reject(); })
      .then(function (value) { value = value.trim(); return value || fallback; })
      .catch(function () { return fallback; })
      .then(function (value) { if (after) after(value); return value; });
  }

  function readJson(url) {
    return fetch(url, { cache: 'no-store' }).then(function (response) { return response.ok ? response.json() : Promise.reject(); });
  }

  // Copies what an element shows; the button says so for a moment. Where the browser will not let a page copy,
  // the value is selected instead, so that Ctrl/Cmd+C takes it
  function copy(button, fromId) {
    if (!button) return;
    button.addEventListener('click', function () {
      var from = byId(fromId);
      var value = from.textContent.trim();
      var said = button.textContent;
      var done = function () { button.textContent = 'Copied'; setTimeout(function () { button.textContent = said; }, 1600); };
      var selected = function () {
        var range = document.createRange(); range.selectNodeContents(from);
        var selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
        button.textContent = 'Selected'; setTimeout(function () { button.textContent = said; }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(value).then(done, selected); else selected();
    });
  }

  // The server's name, as its administrator set it (Settings, General), for the bar and the tab
  function nameOf(health, title) {
    if (health && health.name) { text('name', health.name); document.title = title + ' \u2014 ' + health.name; }
  }

  // The file names the image, "gate1-app:<version>"; people need the version alone
  function version() {
    readText('/version.txt', 'unknown', function (value) {
      value = value.replace(/^gate1-app:/, '');
      text('version', value); text('version-footer', value);
    });
  }

  // The app: a card for each system from the list the release writes beside the installers (manifest.json)
  var SYSTEMS = [
    { key: 'win', name: 'Windows', need: 'Windows 10 or 11, 64-bit.' },
    { key: 'mac', name: 'macOS', need: 'Apple Silicon (M1 and later) or Intel.' },
    { key: 'linux', name: 'Linux', need: 'Ubuntu, Debian, Fedora and others, 64-bit. One file: make it runnable and open it.' }
  ];
  // What a download is for, by system and architecture: the same file name means different machines on different systems
  var ARCHES = { win: { x64: '64-bit PC' }, mac: { arm64: 'Apple Silicon', x64: 'Intel' }, linux: { x86_64: '64-bit' } };
  function size(bytes) { return bytes ? (bytes / 1048576).toFixed(0) + ' MB' : ''; }

  function installers(placeId, noneId) {
    return readJson('/installers/manifest.json')
      .then(function (manifest) {
        var place = byId(placeId);
        place.textContent = '';
        var files = Array.isArray(manifest.files) ? manifest.files : [];
        SYSTEMS.forEach(function (system) {
          var card = document.createElement('div');
          card.className = 'choice';
          var own = files.filter(function (file) { return file.system === system.key; });
          function line(tag, className, value) { var el = document.createElement(tag); el.className = className; el.textContent = value; card.appendChild(el); return el; }
          line('span', 'system', system.name);
          line('p', 'need', system.need);
          if (!own.length) line('p', 'file', 'Not on this server yet. Ask the people who look after it.');
          own.forEach(function (file) {
            var link = document.createElement('a');
            link.className = 'button small';
            link.href = '/installers/' + encodeURIComponent(file.file);
            link.setAttribute('download', file.file);
            link.textContent = 'Download' + (own.length > 1 && file.arch ? ' for ' + ((ARCHES[system.key] || {})[file.arch] || file.arch) : '');
            card.appendChild(link);
            line('p', 'file', (manifest.version ? 'Version ' + manifest.version + ' \u00B7 ' : '') + file.file + (file.size ? ' \u00B7 ' + size(file.size) : ''));
          });
          place.appendChild(card);
        });
        // The installers page says so until the list is read; the welcome page has the cards in place already
        show('loading', false);
        show('cards', true);
        show(noneId, !files.length);
        show('only-here', files.length > 0);
      })
      .catch(function () { byId(placeId).textContent = ''; show('loading', false); show(noneId, true); });
  }

  var page = document.body.dataset.page;

  if (page === 'welcome') {
    // This server's address is the one this page was opened at
    var ADDRESS = window.location.origin;
    text('address', ADDRESS);
    text('address-here', ADDRESS);
    copy(byId('copy-address'), 'address');
    copy(byId('copy-address-2'), 'address-here');

    // Whether the server is ready
    readJson('/api/health')
      .then(function (health) {
        byId('status').className = 'pill ok';
        text('status-text', 'The server is ready.');
        nameOf(health, 'Welcome');
      })
      .catch(function () {
        byId('status').className = 'pill bad';
        text('status-text', 'The server is starting, or something is wrong. Wait a minute and load this page again.');
      });

    // Whether the sign-in page takes asks for an account, so that the right way is shown
    readJson('/api/auth/register')
      .then(function (asked) { show(asked && asked.open ? 'ask' : 'ask-closed', true); })
      .catch(function () { show('ask', true); });

    var FINGERPRINT_FALLBACK = 'Ask the coordinator for the fingerprint.';
    readText('/fingerprint.txt', FINGERPRINT_FALLBACK, function (value) { text('fingerprint', value); text('fingerprint-here', value); });
    copy(byId('copy-fingerprint'), 'fingerprint');
    copy(byId('copy-fingerprint-2'), 'fingerprint-here');
    version();

    // The manuals, when a release put them here: a list of { file, title, for }
    readJson('/manuals/index.json')
      .then(function (list) {
        var place = byId('manual-list');
        (Array.isArray(list) ? list : []).forEach(function (manual) {
          var link = document.createElement('a');
          link.href = '/manuals/' + encodeURIComponent(manual.file);
          function part(tag, value) { var el = document.createElement(tag); el.textContent = value || ''; link.appendChild(el); }
          part('strong', manual.title || manual.file);
          part('span', manual.for);
          place.appendChild(link);
        });
        show('manuals', place.children.length > 0);
        show('nav-manuals', place.children.length > 0);
      })
      .catch(function () { show('manuals', false); });

    installers('installers', 'installers-none');
  }

  if (page === 'installers') {
    readJson('/api/health').then(function (health) { nameOf(health, 'Get the app'); }).catch(function () { /* the name stays Gate 1 */ });
    version();
    installers('cards', 'none');
  }
})();

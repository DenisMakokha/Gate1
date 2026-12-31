#!/usr/bin/env node
// Makes the manuals of the repository into pages of the welcome page.
//
//   node deploy/nas/build-manuals.mjs [--docs <folder of the manuals>] <the www folder>
//
// docs/TRAINING_MANUAL_*.md and docs/DEPLOYMENT_GUIDE.md become <www>/manuals/<name>.html in the
// welcome page's look (gate1.css), and <www>/manuals/index.json lists them for the page:
// [{ file, title, for }]. The Markdown read here is what these manuals are written in (headings,
// paragraphs, lists, tables, fenced code, rules; bold, italic, code and links in a line); anything
// else is shown as it stands. The pages have no script and load nothing from anywhere but this
// server, so Caddy's policy for the welcome page holds for them too. bundle.sh runs this when Node
// is on the machine; the output is the same for the same manuals, so a bundle can be made again.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Who each manual is for, in the order the welcome page shows them (the first three lines of each say it)
const MANUALS = [
  { source: 'TRAINING_MANUAL_EDITORS.md', name: 'editors', for: 'The app at your desk' },
  { source: 'TRAINING_MANUAL_GROUP_LEADERS.md', name: 'group-leaders', for: 'The first line for your own editors' },
  { source: 'TRAINING_MANUAL_QA_TEAM.md', name: 'qa-team', for: 'Quality, corrected' },
  { source: 'TRAINING_MANUAL_BACKUP_TEAM.md', name: 'backup-team', for: 'The second copy' },
  { source: 'TRAINING_MANUAL_COORDINATOR.md', name: 'coordinator', for: 'Running the meeting from the dashboard' },
  { source: 'TRAINING_MANUAL_ADMIN.md', name: 'admin', for: 'Settings, accounts, devices and the record' },
  { source: 'DEPLOYMENT_GUIDE.md', name: 'deployment-guide', title: 'Deployment guide', for: 'Installing, upgrading and looking after the server' },
];

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A heading's id: its words, small and joined by dashes; a second heading with the same words gets a number */
const slug = (text, taken) => {
  const base = text.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9 ]+/g, '').trim().replace(/\s+/g, '-') || 'part';
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  taken.add(id);
  return id;
};

// A link's target, as the page makes it: a manual of this set is a page here; the web is the web;
// a path into the repository (a note, a script) is shown as the path, since the server has no such file
const links = (manuals) => (target) => {
  const [path, hash = ''] = target.split(/(?=#)/);
  const bare = path.replace(/^\.\//, '');
  const manual = manuals.find((one) => one.source.toLowerCase() === bare.toLowerCase());
  if (manual) return { href: `/manuals/${manual.name}.html${hash}`, rel: '', manual };
  if (/^https?:\/\//i.test(path)) return { href: path + hash, rel: ' rel="noopener"', manual: null };
  return null;
};

// A line as HTML. Code spans and links are set apart first (a link's words may hold a code span, and a
// code span may hold asterisks or brackets), then bold and italic, then all is put back
const marks = (words) => escape(words)
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[\s(])\*(?=\S)(.+?)(?<=\S)\*(?=$|[\s.,;:!?)])/g, '$1<em>$2</em>');

const inline = (text, linkOf) => {
  const kept = [];
  const keep = (html) => `\u0000${kept.push(html) - 1}\u0000`;
  let html = text.replace(/`([^`]+)`/g, (_, code) => keep(`<code>${escape(code)}</code>`));
  html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, words, target) => {
    const link = linkOf(target);
    // (a manual named by its file is shown by its title, as the page has it)
    const plain = words.replace(/\u0000(\d+)\u0000/g, (_, at) => kept[Number(at)].replace(/<[^>]+>/g, '')).replace(/`/g, '').trim();
    const shown = link?.manual && plain === link.manual.source ? link.manual.title ?? link.manual.source : words;
    if (link) return keep(`<a href="${escape(link.href)}"${link.rel}>${marks(shown)}</a>`);
    return keep(words.includes('\u0000') ? marks(words) : `<code>${marks(words)}</code>`);
  });
  html = marks(html);
  // A link set apart may hold a code span set apart before it, so all is put back until none is left
  while (/\u0000\d+\u0000/.test(html)) html = html.replace(/\u0000(\d+)\u0000/g, (_, at) => kept[Number(at)]);
  return html;
};

/** A table's cells: split on the bars outside code spans, for a command in a cell may hold one */
const cells = (line) => {
  const out = [];
  let cell = '';
  let inCode = false;
  for (const char of line.trim().replace(/^\|/, '').replace(/\|$/, '')) {
    if (char === '`') inCode = !inCode;
    if (char === '|' && !inCode) { out.push(cell); cell = ''; } else cell += char;
  }
  out.push(cell);
  return out.map((one) => one.trim());
};

const isSeparator = (line) => /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line) && line.includes('-');

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const isOrdered = (marker) => /^\d/.test(marker);

/** The lines of a manual's body as HTML */
const body = (lines, linkOf) => {
  const out = [];
  const taken = new Set();
  let paragraph = [];
  let list = null; // the root list: { indent, numbered, tag, items: [{ lines, children }], parent }
  let open = null; // the list an item goes into now, the deepest open one
  let blankSeen = false;
  let table = null;
  let quote = [];
  let lastBlock = '';

  const closeParagraph = () => { if (paragraph.length) { out.push(`<p>${inline(paragraph.join(' '), linkOf)}</p>`); paragraph = []; lastBlock = 'p'; } };
  // A list is a tree: an item indented under another belongs to a list of that item
  const renderList = (one) => `<${one.tag}>${one.items.map((item) => `<li>${inline(item.lines.join(' '), linkOf)}${item.children ? renderList(item.children) : ''}</li>`).join('')}</${one.tag}>`;
  const closeList = () => {
    if (!list) return;
    out.push(renderList(list));
    list = null; open = null; blankSeen = false; lastBlock = 'list';
  };
  // Where an item goes: in the open list, under its last item when it is indented further, or in the list above
  // when it is indented less; a list of another kind starts another list
  const place = (indent, numbered, text, marker) => {
    if (list && blankSeen && numbered && marker.replace(/[.)]$/, '') === '1' && indent === list.indent) closeList();
    blankSeen = false;
    if (!list) { list = open = { indent, numbered, tag: numbered ? 'ol' : 'ul', items: [], parent: null }; }
    else if (indent > open.indent) {
      const parent = open.items[open.items.length - 1];
      if (!parent.children) parent.children = { indent, numbered, tag: numbered ? 'ol' : 'ul', items: [], parent: open };
      open = parent.children;
    }
    else {
      while (open.parent && open.indent > indent) open = open.parent;
      if (open.indent !== indent || open.numbered !== numbered) { closeList(); list = open = { indent, numbered, tag: numbered ? 'ol' : 'ul', items: [], parent: null }; }
    }
    open.items.push({ lines: [text], children: null });
  };
  const closeTable = () => {
    if (!table) return;
    const [head, , ...rows] = table;
    const cellOf = (text, tag) => `<${tag}${tag === 'th' ? ' scope="col"' : ''}>${inline(text, linkOf)}</${tag}>`;
    out.push(`<div class="table-wrap"><table><thead><tr>${cells(head).map((text) => cellOf(text, 'th')).join('')}</tr></thead>`
      + `<tbody>${rows.map((row) => `<tr>${cells(row).map((text) => cellOf(text, 'td')).join('')}</tr>`).join('')}</tbody></table></div>`);
    table = null; lastBlock = 'table';
  };
  const closeQuote = () => { if (quote.length) { out.push(`<blockquote>${inline(quote.join(' '), linkOf)}</blockquote>`); quote = []; lastBlock = 'quote'; } };
  const closeAll = () => { closeParagraph(); closeList(); closeTable(); closeQuote(); };

  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at];

    const fence = /^(`{3,}|~{3,})\s*(\S*)\s*$/.exec(line);
    if (fence) {
      closeAll();
      const coded = [];
      for (at += 1; at < lines.length && !new RegExp(`^${fence[1][0]}{${fence[1].length},}\\s*$`).test(lines[at]); at += 1) coded.push(lines[at]);
      out.push(`<pre><code${fence[2] ? ` class="language-${escape(fence[2])}"` : ''}>${escape(coded.join('\n'))}</code></pre>`);
      lastBlock = 'code';
      continue;
    }

    if (/^\s*$/.test(line)) {
      closeParagraph(); closeTable(); closeQuote();
      // A blank line inside a list keeps it open while the next thing is an item of the same kind that goes on
      blankSeen = true;
      if (list && !LIST_ITEM.test(lines.slice(at + 1).find((one) => !/^\s*$/.test(one)) ?? '')) closeList();
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      closeAll();
      // A rule before a heading is the heading's own: every one below the first draws a line above it
      if (out.length && out[out.length - 1] === '<hr>') out.pop();
      const level = Math.min(4, Math.max(2, heading[1].length));
      const text = inline(heading[2], linkOf);
      out.push(`<h${level} id="${slug(heading[2], taken)}">${text}</h${level}>`);
      lastBlock = 'h';
      continue;
    }

    if (/^\|\s*/.test(line) || /^\|$/.test(line)) {
      closeParagraph(); closeList(); closeQuote();
      if (table) { table.push(line); continue; }
      if (lines[at + 1] !== undefined && isSeparator(lines[at + 1])) { table = [line, lines[at + 1]]; at += 1; }
      else paragraph.push(line);
      continue;
    }

    const item = LIST_ITEM.exec(line);
    if (item) {
      closeParagraph(); closeTable(); closeQuote();
      place(item[1].length, isOrdered(item[2]), item[3], item[2]);
      continue;
    }

    const quoted = /^>\s?(.*)$/.exec(line);
    if (quoted) { closeParagraph(); closeList(); closeTable(); quote.push(quoted[1]); continue; }

    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { closeAll(); if (lastBlock !== 'hr') { out.push('<hr>'); lastBlock = 'hr'; } continue; }

    if (list) { open.items[open.items.length - 1].lines.push(line.trim()); continue; }
    paragraph.push(line.trim());
  }
  closeAll();
  if (out[out.length - 1] === '<hr>') out.pop();
  return out.join('\n');
};

/** A manual's head: its title and the line of its version, then the paragraph that says who it is for */
const head = (lines) => {
  let at = 0;
  let title = null;
  let version = '';
  const first = /^(#{1,2})\s+(.*)$/.exec(lines[at] ?? '');
  if (!first) return { title: null, version: '', intro: [], rest: lines };
  at += 1;
  const second = /^(#{1,3})\s+(.*)$/.exec(lines[at] ?? '');
  // "Gate 1" over the title, as the training manuals begin
  if (first[1] === '#' && second && second[1].length > 1) { title = second[2]; at += 1; } else title = first[2];
  const third = /^###\s+(.*)$/.exec(lines[at] ?? '');
  if (third) { version = third[1]; at += 1; }
  while (/^\s*$/.test(lines[at] ?? '')) at += 1;
  const intro = [];
  while (at < lines.length && !/^\s*$/.test(lines[at]) && !/^(#{1,6})\s/.test(lines[at])) { intro.push(lines[at].trim()); at += 1; }
  while (/^\s*$/.test(lines[at] ?? '')) at += 1;
  if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[at] ?? '')) at += 1;
  return { title, version, intro, rest: lines.slice(at) };
};

const args = process.argv.slice(2);
const docsAt = args.indexOf('--docs');
const positional = docsAt === -1 ? args : [...args.slice(0, docsAt), ...args.slice(docsAt + 2)];
const docs = resolve(docsAt === -1 ? fileURLToPath(new URL('../../docs/', import.meta.url)) : args[docsAt + 1]);
const www = resolve(positional[0] ?? '.');

const page = ({ manual, title, version, intro, html, others }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} — Gate 1</title>
<link rel="stylesheet" href="/gate1.css">
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>

<header class="top">
  <div class="shell">
    <div class="mark" aria-hidden="true">G1</div>
    <div class="who">
      <strong>Gate 1</strong>
      <span>${escape(title)}</span>
    </div>
    <div class="right">
      <a class="button secondary" href="/">The welcome page</a>
      <a class="button secondary" href="/#manuals">All the manuals</a>
    </div>
  </div>
</header>

<main class="shell" id="main">
  <nav class="nav parts" aria-label="The parts of this manual">${others}</nav>
  <article class="prose">
    <h1>${escape(title)}</h1>
    ${version ? `<p class="version">${escape(version)}</p>` : ''}
    ${intro.length ? `<p class="lead">${intro.join(' ')}</p>` : ''}
${html}
  </article>

  <nav class="manuals more" aria-label="The other manuals">${manual}</nav>
</main>

<footer>
  <div class="shell">
    <span>Gate 1 &middot; ${escape(title)}</span>
    <span class="right">The people who look after this server have the guides.</span>
  </div>
</footer>
</body>
</html>
`;

const manuals = MANUALS.map((one) => ({ ...one, file: `${one.name}.html` }));
const linkOf = links(manuals);
const read = (manual) => readFileSync(join(docs, manual.source), 'utf8').replace(/\r\n/g, '\n').split('\n');
// Every manual's title, so that each page can name the others
const titles = new Map(manuals.map((manual) => {
  const own = head(read(manual)).title;
  return [manual.source, manual.title ?? own ?? manual.source];
}));

const out = join(www, 'manuals');
mkdirSync(out, { recursive: true });
const index = [];

for (const manual of manuals) {
  const { title, version, intro, rest } = head(read(manual));
  const name = titles.get(manual.source);
  const html = body(rest, linkOf);
  // The way around this manual: its parts at the top, and the others at the end
  const parts = [...html.matchAll(/<h2 id="([^"]+)">(.+?)<\/h2>/g)].map(([, id, text]) => `<a href="#${id}">${text}</a>`);
  const others = manuals.filter((one) => one !== manual)
    .map((one) => `<a href="/manuals/${one.file}"><strong>${escape(titles.get(one.source))}</strong><span>${escape(one.for)}</span></a>`).join('\n    ');
  writeFileSync(join(out, manual.file), page({ manual: others, title: name, version, intro: intro.map((line) => inline(line, linkOf)), html, others: parts.join('\n      ') }));
  index.push({ file: manual.file, title: name, for: manual.for });
}

writeFileSync(join(out, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
console.log(`Made ${index.length} manuals into ${out}`);

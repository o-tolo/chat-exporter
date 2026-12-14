import { identify, connect, downloadFiles, googleAccess } from './source.js';
import { normalize } from './normalize.js';
import { assemble, prompt } from './archive.js';
import { zip } from './zip.js';

const el = id => document.getElementById(id);
const tabId = Number(new URL(location.href).searchParams.get('tab'));
const source = await chrome.tabs.get(tabId).then(identify).catch(() => null);
const existing = source?.service === 'Gemini' ? (await chrome.permissions.getAll()).origins : [];
const visible = () => document.querySelector('input:checked')?.value === 'visible';
const extras = [];
let data, archive;

function disclosure() {
  const notes = {
    ChatGPT: 'ChatGPT requires a session token. It stays in the source tab and goes only to chatgpt.com.',
    Claude: 'Uses your signed-in Claude tab to read this conversation and its files.',
    Gemini: 'Uses your signed-in Gemini tab. Chrome may ask for access to four Google file hosts. Declining still exports the text.'
  };
  el('privacy').textContent = visible() ? 'Only rendered text is read. Load earlier messages first.' :
    notes[source.service] + ' Only the selected branch is exported. Unavailable files may leave gaps.';
}

if (source) {
  el('setup').hidden = false;
  el('provider').textContent = source.service;
  el('title').textContent = source.title;
  document.querySelector('fieldset').onchange = disclosure;
  disclosure();
} else {
  el('heading').textContent = 'Open a chat first';
  el('unsupported').hidden = false;
}

function render() {
  archive = assemble(data, source, extras);
  const { files, turns, title } = archive.manifest;
  const count = files.filter(f => f.path).length;
  el('heading').textContent = 'Review your export';
  el('title').textContent = title;
  el('stats').textContent = turns + (turns === 1 ? ' turn' : ' turns') + ' · ' + count +
    (count === 1 ? ' file' : ' files') + ' · Markdown + JSON';
  el('notice').hidden = !archive.notes.length;
  el('issues').replaceChildren(...archive.notes.map(note => {
    const row = document.createElement('li');
    row.textContent = note;
    return row;
  }));
  el('inventory').hidden = !files.length;
  el('files').replaceChildren(...files.map(file => {
    const row = document.createElement('li'), status = document.createElement('span');
    row.textContent = file.path || file.name;
    status.textContent = file.status;
    row.append(status);
    return row;
  }));
  el('report').hidden = el('transfer').hidden = false;
  el('prompt').textContent = prompt;
}

el('prepare').onclick = async () => {
  const textOnly = visible();
  let port, access;
  el('busy').hidden = false;
  el('setup').hidden = true;
  el('progress').textContent = 'Reading conversation…';
  try {
    if (!textOnly && source.service === 'Gemini') {
      access = await googleAccess(existing).catch(() => ({ allowed: false }));
      if (access.allowed) window.addEventListener('pagehide', access.release, { once: true });
    }
    port = await connect(source);
    const raw = await port.request({ kind: textOnly ? 'visible' : 'history' });
    data = normalize(raw, source, textOnly);
    if (!data.conversation.turns.length) throw Error();
    if (access && !access.allowed) data.warnings.push('Google file access was not granted.');
    await downloadFiles(data, source, port, access, (i, n) => {
      el('progress').textContent = 'Reading file ' + i + ' of ' + n + '…';
    });
    data.items = [];
    render();
  } catch (error) {
    el('error').textContent = error.limited ? 'The service limited requests. Try again later.' :
      'Could not read the conversation. Reopen Chat Exporter from the signed-in chat.' +
      (textOnly ? ' Wait for messages to load first.' : ' Or choose visible text only.');
    el('error').hidden = el('setup').hidden = false;
  } finally {
    port?.close();
    el('busy').hidden = true;
    if (access?.allowed) window.removeEventListener('pagehide', access.release);
    try {
      await access?.release?.();
    } catch {
      el('error').textContent = 'Check Google file access in Chrome’s extension settings. Automatic removal failed.';
      el('setup').before(el('error'));
      el('error').hidden = false;
    }
  }
};

el('supplement').onclick = () => el('local').click();
el('local').onchange = async () => {
  el('save').disabled = el('supplement').disabled = true;
  try {
    const additions = [];
    for (const f of el('local').files) additions.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
    extras.push(...additions);
    render();
    el('saved').textContent = 'Added files go in supplemental/. Original file warnings stay in the report.';
  } catch { el('saved').textContent = 'Could not read the selected files.'; }
  finally {
    el('local').value = '';
    el('save').disabled = el('supplement').disabled = false;
  }
};

el('save').onclick = async () => {
  el('save').disabled = el('supplement').disabled = true;
  el('save-label').textContent = 'Packing files…';
  try {
    const blob = await zip(archive.entries);
    const link = document.createElement('a');
    link.download = archive.filename;
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    el('saved').textContent = 'ZIP sent to the browser. Check Downloads before closing.';
  } catch {
    el('saved').textContent = 'Could not build the ZIP. Check available memory and the 4 GiB archive limit.';
  } finally {
    el('save').disabled = el('supplement').disabled = false;
    el('save-label').textContent = 'Download ZIP';
  }
};

el('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(prompt);
    el('copy').textContent = 'Copied';
  } catch {
    el('prompt').parentElement.open = true;
    el('copy').textContent = 'Select the prompt above to copy it';
  }
};

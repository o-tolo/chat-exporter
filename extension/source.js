import { installReader } from './reader.js';

export function identify(tab) {
  if (!tab?.url) return null;
  const { origin, pathname: path, username, password } = new URL(tab.url);
  if (username || password) return null;
  const providers = {
    'https://chatgpt.com': ['ChatGPT', /^\/(?:g\/[\w-]+\/)?c\/([\w-]+)\/?$/],
    'https://claude.ai': ['Claude', /^\/chat\/([\w-]+)\/?$/],
    'https://gemini.google.com': ['Gemini', /^\/(?:u\/\d+\/)?(?:app|gem\/[\w-]+)\/([\w-]+)\/?$/]
  };
  const [service, pattern] = providers[origin] || [];
  const id = pattern?.exec(path)?.[1];
  if (!id) return null;
  const title = tab.title?.replace(/\s+[-—–]\s+(?:ChatGPT|Claude|(?:Google )?Gemini)$/i, '').trim();
  return { tabId: tab.id, origin, path, id, service, title: title || service + ' conversation' };
}

// A single, serial request at a time. Disconnect also cancels the reader.
export async function connect(source) {
  const name = crypto.randomUUID();
  const target = { tabId: source.tabId };
  const [injection] = await chrome.scripting.executeScript({
    target, world: 'ISOLATED', func: installReader, args: [source, name]
  });
  if (!injection?.result) throw Error();
  const port = chrome.tabs.connect(source.tabId, { documentId: injection.documentId, name });
  let pending, closed = false;
  port.onDisconnect.addListener(() => {
    closed = true;
    pending?.reject(Error());
  });
  port.onMessage.addListener(reply => {
    if (!pending) return;
    if (typeof reply.chunk === 'string') {
      pending.parts.push(reply.chunk);
      return;
    }
    const job = pending;
    pending = null;
    if (!reply.ok) {
      job.reject(Object.assign(Error(), { limited: reply.limited }));
      return;
    }
    try {
      if (job.file) {
        const size = job.parts.reduce((n, s) => n + s.length / 4 * 3 - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0), 0);
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const part of job.parts) {
          const raw = atob(part);
          for (let j = 0; j < raw.length; j++) bytes[offset++] = raw.charCodeAt(j);
        }
        job.resolve({ bytes, mime: reply.mime, preview: reply.preview });
      } else {
        job.resolve(JSON.parse(job.parts.join('')));
      }
    } catch { job.reject(Error()); }
  });
  return {
    request(msg) {
      return new Promise((resolve, reject) => {
        if (closed || pending) throw Error();
        pending = { file: msg.kind === 'file', parts: [], resolve, reject };
        port.postMessage(msg);
      });
    },
    close() { port.disconnect(); }
  };
}

export const googleHosts = [
  'lh3.googleusercontent.com', 'lh3.google.com',
  'contribution.usercontent.google.com', 'contribution-rt.usercontent.google.com'
];
const origins = googleHosts.map(host => 'https://' + host + '/*');

// Call from a user gesture. Existing grants are never revoked.
export async function googleAccess(existing = []) {
  const extra = origins.filter(o => !existing.includes(o));
  const allowed = !extra.length || await chrome.permissions.request({ origins: extra });
  return {
    allowed,
    async release() {
      if (allowed && extra.length && !await chrome.permissions.remove({ origins: extra })) throw Error();
    }
  };
}

export function googleAsset(input) {
  const url = new URL(input);
  if (url.protocol !== 'https:' || !googleHosts.includes(url.hostname) || url.port || url.username || url.password) throw Error();
  return url.href;
}

async function googleFile(item) {
  const res = await fetch(googleAsset(item.preview), {
    credentials: 'include', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(60000)
  });
  // CSP also restricts every redirect to the four exact hosts.
  googleAsset(res.url);
  const mime = res.headers.get('content-type')?.split(';')[0];
  if (!res.ok || /^text\/html/i.test(mime)) throw Error();
  return { bytes: new Uint8Array(await res.arrayBuffer()), mime };
}

export async function downloadFiles(data, source, port, access, progress) {
  let limited = false;
  for (const [i, item] of data.items.entries()) {
    progress(i + 1, data.items.length);
    const { id, name, path, target, messages, preview } = item;
    try {
      if (limited) throw Error();
      const google = source.service === 'Gemini';
      if (google && !access?.allowed) throw Error();
      const result = google ? await googleFile(item) :
        await port.request({ kind: 'file', id, name, path, messages, preview });
      if (item.image && !result.bytes.length) throw Error();
      target.bytes = result.bytes;
      target.mime = result.mime || target.mime;
      if (!item.image) target.category = 'binary';
      if (result.preview) target.quality = 'preview';
      else if (target.size && result.bytes.length !== target.size) target.quality = 'size differs';
    } catch (error) {
      if (error.limited) limited = true;
      if (target.text) target.quality = 'extracted text';
      else target.fetchError = 'unavailable';
    }
  }
  if (limited) data.warnings.push('The provider limited file requests. Retry later.');
}

import assert from 'node:assert/strict';
import vm from 'node:vm';
import { connect, identify, downloadFiles } from '../extension/source.js';
import { normalize } from '../extension/normalize.js';
import { assemble } from '../extension/archive.js';

function event() {
  const listeners = new Set();
  return {
    addListener: fn => listeners.add(fn),
    removeListener: fn => listeners.delete(fn),
    emit(...args) { for (const fn of listeners) fn(...args); }
  };
}

// Chrome's isolated execution and JSON-serialized extension port, in memory.
// No browser profile, network access or real account data is used.
export function fixture(url, server, { scripts = [], nodes = [] } = {}) {
  const tab = { id: 21, url, title: 'Winter notes' };
  const location = new URL(url);
  const source = identify(tab);
  const failures = [], calls = [], responses = [];
  const runtime = { id: 'testing', onConnect: event(), getURL: name => 'chrome-extension://testing/' + name };
  const page = {
    chrome: { runtime }, location, document: { scripts, querySelectorAll: () => nodes },
    AbortSignal, AbortController, URL, URLSearchParams, btoa, setTimeout, clearTimeout,
    fetch: async (target, options) => {
      const u = new URL(target);
      calls.push({ u, options });
      try {
        assert.equal(u.origin, source.origin);
        assert.equal(options.credentials, 'same-origin');
        assert.equal(options.redirect, 'error');
        assert.equal(options.mode, 'same-origin');
        assert.equal(options.referrerPolicy, 'no-referrer');
        const res = await server(u, options, calls.length);
        if (res instanceof Response) return res;
        return Response.json(res);
      } catch (e) {
        failures.push(e);
        throw e;
      }
    }
  };
  globalThis.chrome = {
    runtime,
    tabs: {
      get: async () => tab,
      connect(id, { name, documentId }) {
        assert.equal(id, tab.id);
        assert.equal(documentId, 'document');
        const client = { onMessage: event(), onDisconnect: event() };
        const reader = { onMessage: event(), onDisconnect: event(), name,
          sender: { id: runtime.id, url: runtime.getURL('export.html?tab=21') } };
        client.postMessage = msg => queueMicrotask(() => reader.onMessage.emit(JSON.parse(JSON.stringify(msg))));
        reader.postMessage = msg => {
          responses.push(msg);
          queueMicrotask(() => client.onMessage.emit(JSON.parse(JSON.stringify(msg))));
        };
        client.disconnect = () => reader.onDisconnect.emit();
        runtime.onConnect.emit(reader);
        return client;
      }
    },
    scripting: {
      async executeScript({ target, world, func, args }) {
        assert.equal(target.tabId, tab.id);
        assert.equal(world, 'ISOLATED');
        const result = vm.runInNewContext('(' + func.toString() + ')(...args)', { ...page, args }, { timeout: 1000 });
        return [{ result, documentId: 'document' }];
      }
    }
  };
  async function run(visible = false, google = false) {
    const port = await connect(source);
    try {
      const raw = await port.request({ kind: visible ? 'visible' : 'history' });
      const data = normalize(raw, source, visible);
      await downloadFiles(data, source, port, { allowed: google }, () => {});
      return assemble(data, source);
    } finally {
      port.close();
      if (failures.length) throw failures[0];
    }
  }
  return { source, run, responses, calls, location, failures };
}

export const gpt = 'https://chatgpt.com/g/g-a-writer/c/chat-123?token=REMOVE';
export const gem = 'https://gemini.google.com/u/2/app/abcd';
export const claude = 'https://claude.ai/chat/1234';
export function message(id, role, text, attachments = []) {
  return { id, author: { role }, content: { content_type: 'text', parts: [text] }, metadata: { attachments } };
}

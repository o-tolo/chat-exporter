import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fixture, gpt, gem, claude, message } from './harness.js';
import { connect, googleAccess, googleAsset, googleHosts, identify } from '../extension/source.js';
import { assemble, safeName } from '../extension/archive.js';
import { zip } from '../extension/zip.js';

test('manifest grants no automatic page access and permits only exact Google file hosts', () => {
  const manifest = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting']);
  for (const key of ['host_permissions', 'content_scripts', 'externally_connectable', 'web_accessible_resources', 'update_url']) {
    assert.equal(manifest[key], undefined);
  }
  assert.deepEqual(manifest.optional_host_permissions, googleHosts.map(h => 'https://' + h + '/*'));
  const csp = manifest.content_security_policy.extension_pages;
  assert.equal(csp.split('; ').find(s => s.startsWith('connect-src')), 'connect-src ' + googleHosts.map(h => 'https://' + h).join(' '));
  assert.match(csp, /default-src 'none'; script-src 'self';/);
  assert.doesNotMatch(csp, /unsafe-|\*/);
});

test('static review guard for dynamic code, storage, logs and network surface', () => {
  const networking = [];
  for (const name of readdirSync('extension', { recursive: true }).filter(x => x.endsWith('.js'))) {
    const source = readFileSync('extension/' + name, 'utf8').replace(/^\s*\* .*$/gm, '');
    assert.doesNotMatch(source, /\beval\s*\(|\bFunction\s*\(|\bimport\s*\(|\bWebSocket\b|\bsendBeacon\b|\bXMLHttpRequest\b|innerHTML|document\.cookie|chrome\.(storage|cookies)|localStorage|sessionStorage|\.dispatchEvent\(|console\./, name);
    if (/\bfetch\s*\(/.test(source)) networking.push(name);
    if (name.startsWith('format/')) {
      assert.doesNotMatch(source, /^(?!\s*(?:\*|\/\/)).*\b(?:chrome|document|window|self|globalThis|navigator|location)\s*\.\s*\w+/m, name);
    }
  }
  assert.deepEqual(networking.sort(), ['reader.js', 'source.js']);
});

test('URL checks reject fake sites, non-chat pages, insecure protocols and arbitrary Google hosts', () => {
  for (const url of [gpt, gem, claude, 'https://gemini.google.com/gem/something/a1']) assert.ok(identify({ url }));
  for (const url of ['https://chatgpt.com.example/c/123', 'http://claude.ai/chat/a', 'https://gemini.google.com/app',
    'https://chatgpt.com:404/c/id', 'https://chatgpt.com@other.example/c/a', 'https://claude.ai/chat/a/b', 'chrome://settings']) {
    assert.equal(identify({ url }), null);
  }
  for (const url of ['https://evilgoogleusercontent.com/a', 'https://lh3.google.com.evil.example/a', 'https://lh3.google.com:8000/',
    'http://lh3.google.com/a', 'https://user:pass@lh3.google.com/a', 'https://accounts.google.com/', 'data:,test']) {
    assert.throws(() => googleAsset(url));
  }
  assert.ok(googleAsset('https://lh3.googleusercontent.com/asset'));
});

test('a different chat after opening the export tab cannot be read', async () => {
  const f = fixture(claude, () => assert.fail('Unexpected request'));
  f.location.pathname = '/chat/other';
  await assert.rejects(connect(f.source));
  assert.equal(f.calls.length, 0);
});

test('untrusted signed file URLs never receive requests or bearer data', async () => {
  for (const url of ['https://lookalikechatgpt.com/backend-api/estuary/content', 'https://chatgpt.com@other.example/backend-api/estuary/content',
    'https://chatgpt.com/api/auth/session', 'http://chatgpt.com/backend-api/estuary/content', 'https://other.example/']) {
    const f = fixture(gpt, u => {
      if (u.pathname === '/api/auth/session') return { accessToken: 'SENSITIVE' };
      if (u.pathname.includes('conversations')) return { messages: [message('m', 'user', 'test', [{ id: 'file-123', name: 'upload.pdf' }])],
        page_info: { has_previous_page: false } };
      if (u.pathname.startsWith('/backend-api/files/')) return { download_url: url };
      assert.fail('Unexpected destination');
    });
    const result = await f.run();
    assert.equal(f.calls.filter(c => c.u.pathname === '/api/auth/session').length, 1);
    assert.doesNotMatch(JSON.stringify(f.responses), /SENSITIVE/);
    assert.equal(result.manifest.files[0].status, 'missing');
  }
});

test('a repeated history cursor aborts, never reporting a complete export', async () => {
  const f = fixture(gpt, u => u.pathname === '/api/auth/session' ? { accessToken: 'fake' } :
    { messages: [message('1', 'user', 'test')], page_info: { has_previous_page: true, start_cursor: 'stuck' } });
  await assert.rejects(f.run());
  assert.equal(f.calls.length, 3);
});

test('Gemini permission denial and release preserve existing grants', async () => {
  const first = 'https://' + googleHosts[0] + '/*';
  const removed = [];
  globalThis.chrome = { permissions: {
    request: async () => false,
    remove: async p => { removed.push(...p.origins); return true; }
  } };
  const denied = await googleAccess();
  assert.equal(denied.allowed, false);
  await denied.release();
  assert.equal(removed.length, 0);
  chrome.permissions.request = async () => true;
  const grant = await googleAccess([first]);
  await grant.release();
  assert.equal(removed.length, googleHosts.length - 1);
  assert.ok(!removed.includes(first));
});

test('filenames are safe, unique and relative, and no raw HTML is rendered', async () => {
  for (const s of ['../foo', '..', 'a\\..\\x', 'a\u202eb', 'a/b', 'nul', 'COM1.exe', '🤖'.repeat(500)]) {
    const name = safeName(s);
    assert.doesNotMatch(name, /[\\/\u202e]|^\.+$|^(?:nul|COM1)\b/i);
    assert.ok(Buffer.byteLength(name) < 255);
  }
  const f = fixture(claude, () => {}, { nodes: [{ innerText: '<script>danger()</script>', closest: () => null, matches: () => true, querySelector: () => null }] });
  const result = await f.run(true);
  assert.match(result.entries.get('conversation.md'), /<script>danger\(\)<\/script>/);
  await assert.rejects(zip(new Map([['../readme.txt','text']])));
  const extra = ['a.txt', 'A.txt'].map(name => ({ name, bytes: new Uint8Array([1]) }));
  const built = assemble({ warnings: [], conversation: { turns: [{ role: 'human', attachments: [], blocks: [] }], artifacts: [] } }, f.source, extra);
  assert.ok(built.entries.has('supplemental/2-A.txt'));
});

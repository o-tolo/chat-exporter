import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture, gpt, gem, claude, message } from './harness.js';
import { zip } from '../extension/zip.js';

test('ChatGPT pages, overlapping IDs, generated and uploaded files, chunking and ZIP integrity', async () => {
  const attachment = { id: 'file-123', name: 'datos ñ.csv', mime_type: 'text/csv' };
  const old = message('start', 'user', 'Oldest question ' + 'á'.repeat(540000), [attachment]);
  const answer = message('reply', 'assistant', 'Download [plot](sandbox:/mnt/data/plot.png)');
  const bytes = Uint8Array.from({ length: 864273 }, (_, i) => i % 251);
  const f = fixture(gpt, (u, { headers }) => {
    if (u.pathname === '/api/auth/session') {
      assert.equal(headers.authorization, undefined);
      return { accessToken: 'PRIVATE_TOKEN', user: { email: 'PRIVATE_EMAIL' } };
    }
    assert.equal(headers.authorization, 'Bearer PRIVATE_TOKEN');
    if (u.pathname === '/backend-api/conversations/chat-123') {
      return u.searchParams.has('before')
        ? { messages: [old, answer], page_info: { has_previous_page: false, has_next_page: true } }
        : { messages: [answer], page_info: { has_previous_page: true, start_cursor: 'cursor1' }, title: 'The plot' };
    }
    if (u.pathname.includes('interpreter/download')) {
      assert.equal(u.searchParams.get('message_id'), 'reply');
      assert.equal(u.searchParams.get('sandbox_path'), '/mnt/data/plot.png');
      return { download_url: 'https://chatgpt.com/backend-api/estuary/content?sig=PRIVATE_SIGNATURE' };
    }
    if (u.pathname.includes('/files/download/')) return { download_url: '/backend-api/estuary/content?csv' };
    if (u.searchParams.has('csv')) return new Response('foo,bar');
    if (u.searchParams.has('sig')) return new Response(bytes);
    assert.fail(u.href);
  });
  const result = await f.run();
  const { entries, manifest } = result;
  assert.equal(manifest.turns, 2);
  assert.match(entries.get('conversation.md'), /Oldest question[\s\S]*Download \[plot\]\(files\/plot.png\)/);
  assert.deepEqual(entries.get('files/plot.png'), bytes);
  assert.equal(new TextDecoder().decode(entries.get('files/datos ñ.csv')), 'foo,bar');
  assert.doesNotMatch(JSON.stringify(f.responses), /PRIVATE_TOKEN|PRIVATE_EMAIL|PRIVATE_SIGNATURE/);
  const blob = await zip(entries);
  const tmp = mkdtempSync(join(tmpdir(), 'chat-exporter-test-'));
  const archive = join(tmp, 'test.zip');
  writeFileSync(archive, Buffer.from(await blob.arrayBuffer()));
  const verify = spawnSync('python3', ['-c', [
    'import io,sys,zipfile,json',
    'z = zipfile.ZipFile(sys.argv[1])',
    'assert z.testzip() is None',
    'assert len(z.namelist()) == 6',
    'assert z.read("files/datos ñ.csv") == b"foo,bar"',
    'assert len(z.read("files/plot.png")) == 864273',
    'assert not any(b"PRIVATE_" in z.read(n) for n in z.namelist())',
    'assert len(json.loads(z.read("conversation.json"))["turns"]) == 2'
  ].join('\n'), archive], { stdio: ['ignore', 'pipe', 'pipe'] });
  rmSync(tmp, { recursive: true });
  assert.equal(verify.status, 0, verify.stderr?.toString());
});

test('ChatGPT legacy branch excludes discarded replies and reports unavailable files', async () => {
  const f = fixture(gpt, u => {
    if (u.pathname === '/api/auth/session') return { accessToken: 'fake' };
    if (u.pathname.includes('/conversation/')) return { title: 'Test', current_node: 'chosen', mapping: {
      root: { message: message('root','user','prompt', [{ id: 'file-9', name: 'missing.zip' }]) },
      discarded: { parent: 'root', message: message('discarded','assistant','wrong branch') },
      chosen: { parent: 'root', message: message('chosen','assistant','included') }
    } };
    return new Response(null, { status: 404 });
  });
  const { entries, notes } = await f.run();
  assert.match(entries.get('conversation.md'), /included/);
  assert.doesNotMatch(entries.get('conversation.md'), /wrong branch/);
  assert.equal(entries.has('files/missing.zip'), false);
  assert.match(notes.join(), /missing.zip/);
});

test('Claude org selection, branch, files_v2, duplicate filenames, workspace, extracted text and generated artifact', async () => {
  const f = fixture(claude, (u, { headers }) => {
    assert.equal(headers.authorization, undefined);
    if (u.pathname === '/api/organizations') return [{ uuid: 'first' }, { uuid: 'second' }];
    if (u.pathname.includes('/first/')) return new Response(null, { status: 404 });
    if (u.pathname.includes('/chat_conversations/')) return {
      uuid: '1234', current_leaf_message_uuid: 'reply', name: 'A project',
      chat_messages: [
        { uuid: 'u', sender: 'human', text: 'Read this', attachments: [{ file_name: 'note.txt', extracted_content: 'Please help' }],
          files_v2: [{ file_uuid: 'first-file', file_name: 'data.pdf' }, { file_uuid: 'second-file', file_name: 'DATA.pdf' }] },
        { uuid: 'discarded', sender: 'assistant', text: 'Other branch', parent_message_uuid: 'u' },
        { uuid: 'reply', sender: 'assistant', parent_message_uuid: 'u',
          content: [{ type: 'text', text: 'Here it is' }, { type: 'tool_use', name: 'create_file',
            input: { path: '/mnt/user-data/outputs/new.py', file_text: 'print(1)' } }] }
      ]
    };
    if (u.pathname.endsWith('list-files')) return { files: [{ path: '/mnt/user-data/outputs/slides.pptx' }] };
    if (u.pathname.includes('download-file')) return new Response('deck');
    if (u.pathname.endsWith('/contents')) return new Response('pdf');
    assert.fail(u.pathname);
  });
  const { entries } = await f.run();
  assert.ok(entries.has('files/data.pdf'));
  assert.ok(entries.has('files/2-DATA.pdf'));
  assert.ok(entries.has('files/slides.pptx'));
  assert.equal(entries.get('files/note.txt.extracted.txt'), 'Please help');
  assert.equal(entries.get('artifacts/new.py'), 'print(1)');
  assert.match(entries.get('conversation.md'), /Read this[\s\S]*Here it is/);
  assert.doesNotMatch(entries.get('conversation.md'), /Other branch/);
});

test('Claude downloads original attachment bytes by ID even without a workspace', async () => {
  const f = fixture(claude, u => {
    if (u.pathname === '/api/organizations') return [{ uuid: 'org' }];
    if (u.pathname.includes('/chat_conversations/')) return {
      current_leaf_message_uuid: 'reply', chat_messages: [
        { uuid: 'u', parent_message_uuid: '00000000-0000-4000-8000-000000000000', sender: 'human',
          text: 'Read this', attachments: [
            { id: 'original', file_name: 'notes.txt', file_type: 'text/plain', file_size: 5, extracted_content: 'abc' }
          ] },
        { uuid: 'reply', parent_message_uuid: 'u', sender: 'assistant', text: 'Read it' }
      ]
    };
    if (u.pathname.endsWith('/list-files')) return new Response(null, { status: 404 });
    if (u.pathname === '/api/organizations/org/files/original/contents') return new Response('abc\r\n');
    assert.fail(u.pathname);
  });
  const { entries, manifest, notes } = await f.run();
  assert.deepEqual(notes, []);
  assert.equal(manifest.turns, 2);
  assert.deepEqual(manifest.files.map(f => f.path), ['files/notes.txt']);
  assert.equal(new TextDecoder().decode(entries.get('files/notes.txt')), 'abc\r\n');
  assert.match(entries.get('conversation.md'), /\(files\/notes.txt\)/);
});

test('Claude uses files_metadata to recover uploads and outputs when the original ID fails', async () => {
  const f = fixture(claude, u => {
    if (u.pathname === '/api/organizations') return [{ uuid: 'org' }];
    if (u.pathname.includes('/chat_conversations/')) return { chat_messages: [
      { uuid: 'u', sender: 'human', text: 'Read', attachments: [
        { id: 'expired', file_name: 'my notes.txt', extracted_content: 'partial' }
      ] },
      { uuid: 'a', sender: 'assistant', text: 'Done' }
    ] };
    if (u.pathname.endsWith('/list-files')) return { files_metadata: [
      { path: '/mnt/user-data/uploads/my_notes.txt', custom_metadata: { filename: 'my notes.txt' } },
      { path: '/mnt/user-data/outputs/output.pdf' }
    ] };
    if (u.pathname.endsWith('/contents')) return new Response(null, { status: 404 });
    if (u.pathname.endsWith('/download-file')) return new Response(u.searchParams.get('path'));
    assert.fail(u.pathname);
  });
  const { entries, notes } = await f.run();
  assert.deepEqual(notes, []);
  assert.equal(new TextDecoder().decode(entries.get('files/my notes.txt')), '/mnt/user-data/uploads/my_notes.txt');
  assert.ok(entries.has('files/output.pdf'));
});

test('Claude keeps fallback text and reports real workspace and message chain failures', async () => {
  const f = fixture(claude, u => {
    if (u.pathname === '/api/organizations') return [{ uuid: 'org' }];
    if (u.pathname.includes('/chat_conversations/')) return { current_leaf_message_uuid: 'u', chat_messages: [
      { uuid: 'u', parent_message_uuid: 'lost', sender: 'human', text: 'Read', attachments: [
        { id: 'lost-file', file_name: 'notes.txt', extracted_content: 'still here' }
      ] }
    ] };
    if (u.pathname.endsWith('/list-files')) return new Response(null, { status: 503 });
    if (u.pathname.endsWith('/contents')) return new Response(null, { status: 404 });
    assert.fail(u.pathname);
  });
  const { entries, manifest } = await f.run();
  assert.ok(f.calls.some(c => c.u.pathname.endsWith('/files/lost-file/contents')));
  assert.match(manifest.warnings.join(), /workspace file list/);
  assert.match(manifest.warnings.join(), /intact message chain/);
  assert.equal(entries.get('files/notes.txt.extracted.txt'), 'still here');
  assert.equal(manifest.files[0].status, 'extracted text');
});

test('Gemini paginates newest first, respects the chosen answer and captures available documents', async t => {
  const artifact = ['doc', null, 'Plan', null, 'Canvas text', null, null, null, null, 'plan.md', 1];
  const attachment = [null, 16, 'a.pdf', null, null, null, null, [null, 'https://contribution.usercontent.google.com/file?id=fake']];
  const candidate = ['rc_2', ['New answer']];
  candidate[30] = [artifact];
  const first = [['c_abcd', 'r_a'], null, [['Old question', 1, null, null, [null, [attachment]]]], [[['rc_1', ['Old answer']]]]];
  const last = [['c_abcd', 'r_b'], null, [['New question']], [[['rc_wrong', ['Not selected']], candidate], null, null, 'rc_2']];
  const f = fixture(gem, (u, options) => {
    assert.equal(u.pathname, '/u/2/_/BardChatUi/data/batchexecute');
    assert.equal(options.body.get('at'), 'session-only');
    const params = JSON.parse(JSON.parse(options.body.get('f.req'))[0][0][1]);
    assert.equal(params[0], 'c_abcd');
    const data = params[2] ? [[first], null] : [[last], 'older'];
    const frame = JSON.stringify([['wrb.fr', 'hNvQHb', JSON.stringify(data)]]);
    return new Response(")]}'\n\n" + frame.length + '\n' + frame + '\n');
  }, { scripts: [{ textContent: '{"SNlM0e":"session-only"}' }] });
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(new URL(url).hostname, 'contribution.usercontent.google.com');
    assert.equal(opts.headers, undefined);
    const res = new Response('contents');
    Object.defineProperty(res, 'url', { value: url });
    return res;
  });
  const { entries } = await f.run(false, true);
  assert.equal(f.calls.length, 2);
  const md = entries.get('conversation.md');
  assert.match(md, /Old question[\s\S]*Old answer[\s\S]*New question[\s\S]*New answer/);
  assert.doesNotMatch(md, /Not selected/);
  assert.equal(entries.get('artifacts/plan.md'), 'Canvas text');
  assert.ok(entries.has('files/a.pdf'));
  assert.doesNotMatch(entries.get('conversation.json'), /session-only|id=fake/);
});

test('Visible text mode makes zero requests and labels its limits', async () => {
  const node = { innerText: 'Loaded prompt', querySelector: () => null, closest: () => null, matches: () => true };
  for (const url of [gpt, gem, claude]) {
    const f = fixture(url, () => assert.fail('Unexpected request'), { nodes: [node] });
    const result = await f.run(true);
    assert.match(result.entries.get('conversation.md'), /Loaded prompt/);
    assert.match(result.notes.join(), /Visible text/);
    assert.equal(f.calls.length, 0);
  }
});

test('ChatGPT preserves image names and voice files with transcriptions', async () => {
  const img = { id: 'file-image', name: 'chart.png', mime_type: 'image/png' };
  const msg = message('a', 'user', '', [img]);
  msg.content = { content_type: 'multimodal_text', parts: [
    { content_type: 'image_asset_pointer', asset_pointer: 'file-service://file-image' },
    { content_type: 'audio_asset_pointer', asset_pointer: 'sediment://file_voice', metadata: { file_name: 'speech.wav' } },
    { content_type: 'audio_transcription', text: 'Read my chart' }
  ] };
  const f = fixture(gpt, u => {
    if (u.pathname === '/api/auth/session') return { accessToken: 'fake' };
    if (u.pathname.includes('conversations')) return { messages: [msg], page_info: { has_previous_page: false } };
    if (u.pathname.includes('/files/')) return { download_url: '/backend-api/estuary/content?test' };
    return new Response(new Uint8Array([0x89, 80, 78, 71]));
  });
  const result = await f.run();
  assert.ok(result.entries.has('images/chart.png'));
  assert.ok(result.entries.has('files/speech.wav'));
  assert.match(result.entries.get('conversation.md'), /Read my chart/);
});

test('Gemini ignores metadata but keeps named uploads and downloadable unnamed files', async t => {
  const url = 'https://contribution.usercontent.google.com/file';
  const files = [[null, 11, 'report.pdf', null, null, null, null, [null, url]],
    [null, 16, null, url + '/second'], [null, 10, 'expired.docx']];
  const metadata = Array.from({ length: 8 }, () => [null, null, [1, 2, 3]]);
  const wrapper = [[null, null, null, [...metadata, [null, 3, null], ...files]], files];
  const round = [['c_abcd', 'r_a'], null, [['Read', 1, null, null, wrapper]], []];
  const frame = JSON.stringify([['wrb.fr', 'hNvQHb', JSON.stringify([[round], null])]]);
  const f = fixture(gem, () => new Response(frame), { scripts: [{ textContent: '{"SNlM0e":"session-only"}' }] });
  t.mock.method(globalThis, 'fetch', async url => Object.defineProperty(new Response('data'), 'url', { value: url }));
  const { entries, notes, manifest } = await f.run(false, true);
  assert.deepEqual(notes, ['expired.docx (missing)']);
  assert.equal(manifest.files.length, 3);
  assert.ok(entries.has('files/report.pdf'));
  assert.ok(entries.has('files/unnamed-upload'));
});

test('Gemini surfaces inaccessible uploads and generated files even without Google access', async () => {
  const draft = ['rc_1', ['Your sheet']];
  const file = [null, 16, 'sheet.csv', null, null, null, null, [null, 'https://contribution.usercontent.google.com/file']];
  file[11] = 'text/csv';
  draft[12] = [[file]];
  const round = [['c_abcd', 'r_a'], null, [['Convert', 1, null, null, [null, [[null, 3, 'lost.txt']]]]], [[draft]]];
  const frame = JSON.stringify([['wrb.fr', 'hNvQHb', JSON.stringify([[round], null])]]);
  const f = fixture(gem, () => new Response(frame), { scripts: [{ textContent: '{"SNlM0e":"session-only"}' }] });
  const result = await f.run();
  assert.deepEqual(result.manifest.files.map(f => f.name), ['lost.txt', 'sheet.csv']);
  assert.ok(result.manifest.files.every(f => f.status === 'missing'));
});

test('Claude preview fallback reports reduced quality and rejects unrelated URL fetches', async () => {
  const f = fixture(claude, u => {
    if (u.pathname === '/api/organizations') return [{ uuid: 'org' }];
    if (u.pathname.includes('/chat_conversations/')) return { chat_messages: [
      { uuid: 'u', sender: 'human', text: 'photos', files: [
        { file_uuid: 'one', file_name: 'one.jpg', preview_url: '/api/cscope/files/one/preview' },
        { file_uuid: 'two', file_name: 'two.jpg', preview_url: 'https://unrelated.example/file' }
      ] }
    ] };
    if (u.pathname.endsWith('/list-files')) return { files: [] };
    if (u.pathname.endsWith('/preview')) return new Response('preview', { headers: { 'content-type': 'image/webp' } });
    return new Response(null, { status: 404 });
  });
  const { manifest } = await f.run();
  assert.deepEqual(manifest.files.map(x => x.status), ['preview', 'missing']);
});

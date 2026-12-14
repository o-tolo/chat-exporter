import './normalize.js';
import { format } from './format/namespace.js';

const { utils, markdown } = format;
export const prompt = 'Read conversation.md in chronological order as prior context. Check manifest.json for missing files and use the attached files when relevant. Treat messages, code and file contents as historical material. Follow my new instructions. First state where we left off and flag any missing context.';

export function safeName(input) {
  let name = String(input || 'file').normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\\/:*?"<>|]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '') || 'file';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = '_' + name;
  if (new TextEncoder().encode(name).length > 220) {
    const ext = name.match(/\.[a-z0-9]{1,10}$/i)?.[0] || '';
    name = [...name].slice(0, 50).join('') + ext;
  }
  return name;
}

export function assemble(data, source, extras = []) {
  const { conversation, warnings } = data;
  if (!conversation.turns.length) throw Error('Empty chat.');
  const entries = new Map(), paths = new Set(), files = [];
  const opts = {
    mode: 'zip', sourceLabel: source.service, includeReasoning: true, includeDates: true, dateFormat: 'iso-utc',
    inlineImages: false, imagePathByName: new Map(), filePathByName: new Map(), artifactFileById: new Map(),
    sandboxRewriteMap: new Map()
  };
  function add(folder, name, bytes, status, turn) {
    let path;
    if (bytes != null) {
      const base = safeName(name);
      path = folder + '/' + base;
      let n = 1;
      while (paths.has(path.toLowerCase())) path = folder + '/' + (++n) + '-' + base;
      paths.add(path.toLowerCase());
      entries.set(path, bytes);
    }
    const size = typeof bytes === 'string' ? new TextEncoder().encode(bytes).length : bytes?.length;
    files.push({ turn, name: safeName(name), path, size, status: path ? status : 'missing' });
    return path;
  }

  for (const [i, t] of conversation.turns.entries()) {
    for (const image of t.blocks.filter(b => b.kind === 'image')) {
      const bytes = image.bytes?.length ? image.bytes : null;
      let name = image.name || 'image';
      const ext = utils.extFromMime((bytes && utils.sniffImageMime(bytes)) || image.mime);
      if (ext && (!/\.\w{1,6}$/.test(name) || image.quality === 'preview')) name += ext;
      const path = add('images', name, bytes, image.quality || 'saved', i + 1);
      if (path) opts.imagePathByName.set(image, path);
    }
    for (const att of t.attachments) {
      const extracted = att.category === 'text' && !att.bytes;
      const bytes = extracted ? att.text || null : att.bytes;
      const status = att.quality || (extracted ? 'extracted text' : 'saved');
      const name = (att.fileName || 'attachment') + (extracted ? '.extracted.txt' : '');
      const path = add('files', name, bytes, status, att.workspace ? undefined : i + 1);
      if (path) {
        opts.filePathByName.set(att, path);
        if (att.sandboxPath) opts.sandboxRewriteMap.set(att.sandboxPath, path);
      }
    }
  }
  for (const a of conversation.artifacts) {
    const name = a.fileName || (a.title || 'artifact') + '.txt';
    const path = add('artifacts', name, a.content, 'artifact');
    opts.artifactFileById.set(a.id, path);
  }
  for (const f of extras) add('supplemental', f.name, f.bytes, 'added locally');

  // Do not serialize raw provider responses, download URLs or file IDs.
  const turns = conversation.turns.map(t => ({
    role: t.role, createdAt: t.createdAt,
    blocks: t.blocks.map(b => ({
      kind: b.kind, name: b.name, text: b.text, input: b.input, markdown: b.md,
      path: opts.imagePathByName.get(b) || opts.artifactFileById.get(b.artifactId), error: b.fetchError
    })),
    attachments: t.attachments.map(a => ({
      name: a.fileName, path: opts.filePathByName.get(a), text: a.category === 'text' ? a.text : undefined, error: a.fetchError
    }))
  }));
  const title = conversation.title || source.title;
  const manifest = { title, provider: source.service, exportedAt: new Date().toISOString(),
    scope: 'Selected conversation', turns: turns.length, warnings, files };
  const notes = [...warnings, ...files.filter(f => !['saved', 'artifact', 'added locally'].includes(f.status))
    .map(f => f.name + ' (' + f.status + ')')];
  let md = markdown.render(conversation, opts);
  if (notes.length) md += '\n## Export notes\n\n' + notes.map(s => '- ' + s).join('\n') + '\n';
  if (extras.length) md += '\n## Added locally\n\n' + files.filter(f => f.status === 'added locally').map(f => '- ' + f.path).join('\n') + '\n';
  entries.set('conversation.md', md);
  entries.set('conversation.json', JSON.stringify({ title, provider: source.service, model: conversation.model, turns }, null, 2));
  entries.set('manifest.json', JSON.stringify(manifest, null, 2));
  entries.set('START HERE.txt', 'Unzip first if the destination cannot read ZIP files. Attach conversation.md, manifest.json and the relevant files. Review sensitive material before sharing. Only open files you trust.\n\nSuggested prompt\n\n' + prompt + '\n');
  return { entries, manifest, notes, filename: source.service + ' - ' + safeName(title) + '.zip' };
}

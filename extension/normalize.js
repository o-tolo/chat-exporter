import { format } from './format/namespace.js';
import './format/core/utils.js';
import './format/core/markdown.js';
import './format/adapters/claude/tools.js';
import './format/adapters/claude/widgets.js';
import './format/adapters/claude/sheets.js';
import './format/adapters/claude/boards.js';
import './format/adapters/claude/normalize.js';
import './format/adapters/chatgpt/genui/parse.js';
import './format/adapters/chatgpt/genui/expr.js';
import './format/adapters/chatgpt/genui/core.js';
import './format/adapters/chatgpt/genui/template.js';
import './format/adapters/chatgpt/genui/svg.js';
import './format/adapters/chatgpt/genui/components/layout.js';
import './format/adapters/chatgpt/genui/components/data.js';
import './format/adapters/chatgpt/genui/components/controls.js';
import './format/adapters/chatgpt/genui/components/widgets.js';
import './format/adapters/chatgpt/genui/render.js';
import './format/adapters/chatgpt/normalize.js';
import './format/adapters/gemini/components.js';
import './format/adapters/gemini/normalize.js';

// Everything below runs in the extension tab, outside the provider page.

const turn = (role, text) => ({ role, blocks: [{ kind: 'text', text }], attachments: [] });

function chatgpt(raw, warnings) {
  if (raw.unverified) warnings.push('ChatGPT did not confirm the start of the history.');
  if (raw.messages) {
    // Adapt the newer flat, paginated response to the selected-branch reader.
    raw.mapping = Object.create(null);
    let parent = null;
    for (const row of raw.messages) {
      const message = row.message || row;
      const id = message.id || row.id;
      if (!id || !message.author) throw Error('Unsupported ChatGPT message.');
      if (raw.mapping[id]) continue;
      raw.mapping[id] = { id, parent, message };
      parent = id;
    }
    raw.current_node = parent;
  } else if (!raw.current_node) throw Error('No selected branch.');
  const seen = new Set();
  const metadata = new Map();
  for (let key = raw.current_node; key; key = raw.mapping[key].parent) {
    if (!Object.hasOwn(raw.mapping, key) || seen.has(key)) {
      warnings.push('The ChatGPT message chain has a gap.');
      break;
    }
    seen.add(key);
    const message = raw.mapping[key].message;
    if (!message) continue;
    message.id ||= key;
    // Some image pointers use the older file-service scheme.
    for (const part of message.content?.parts || []) {
      if (typeof part?.asset_pointer === 'string') part.asset_pointer = part.asset_pointer.replace(/^file-service:\/\//, 'sediment://');
      if (/^(?:audio|video|real_time_user_audio_video)_asset_pointer$/.test(part?.content_type)) {
        const id = /^sediment:\/\/(file[-_][\w-]+)$/.exec(part.asset_pointer)?.[1];
        if (!id) {
          warnings.push('A media original was unavailable. Check the transcript.');
          continue;
        }
        message.metadata ||= {};
        const files = message.metadata.attachments ||= [];
        if (!files.some(f => f.id === id)) files.push({ id, name: part.metadata?.file_name || id, mime_type: part.metadata?.mime_type });
      }
    }
    for (const file of message.metadata?.attachments || []) {
      file.id ||= file.file_id;
      if (!file.id) warnings.push('Missing attachment ID for ' + (file.name || 'an upload') + '.');
      else metadata.set(file.id, file);
    }
  }
  const result = format.chatgptNormalize.normalize(raw, {});
  for (const { ref, turnIndex, blockIndex } of result.imageRefs) {
    const original = metadata.get(ref.fileId);
    const image = result.conversation.turns[turnIndex].blocks[blockIndex];
    if (original?.name) image.name = original.name;
    if (original?.size) image.size = original.size;
  }
  return result;
}

function claude(raw, warnings) {
  const sources = new Map();
  for (const message of raw.chat_messages) {
    const files = new Map();
    for (const f of [...(message.files || []), ...(message.files_v2 || [])]) {
      const id = f.file_uuid || f.uuid || f.id;
      const item = { ...files.get(id), ...f, file_uuid: id, file_name: f.file_name || f.filename || f.name || files.get(id)?.file_name };
      files.set(id || item, item);
      if (id) sources.set(id, item);
    }
    message.files = [...files.values()];
  }
  const result = format.claudeNormalize.normalize(raw, {});
  for (const { ref } of result.imageRefs) ref.path = sources.get(ref.fileUuid)?.path;
  const { conversation } = result;
  const found = new Set(result.imageRefs.map(({ ref }) => ref.path).filter(Boolean));
  for (const message of conversation.turns) {
    for (const att of message.attachments) {
      if (att.path) found.add(att.path);
      if (att.fileUuid) {
        const f = sources.get(att.fileUuid);
        att.preview = f?.document_asset?.url || f?.preview_url;
      }
    }
  }
  // Recover files that were delivered in the workspace but lack a file ID.
  for (const entry of Array.isArray(raw.workspace) ? raw.workspace : []) {
    const path = typeof entry === 'string' ? entry : entry?.path;
    if (!/^\/mnt\/user-data\/(outputs|uploads)\/.*[^/]$/.test(path) || found.has(path) || entry.is_directory) continue;
    const name = entry.custom_metadata?.filename || path.split('/').pop();
    const role = path.startsWith('/mnt/user-data/uploads/') ? 'human' : 'assistant';
    const matching = conversation.turns.filter(t => t.role === role).flatMap(t => t.attachments)
      .find(a => !a.path && a.fileName === name);
    if (matching) matching.path = path;
    else {
      const target = conversation.turns.findLast(t => t.role === role) || conversation.turns.at(-1);
      target?.attachments.push({ category: 'binary', path, fileName: name, workspace: true });
    }
    found.add(path);
  }
  if (!Array.isArray(raw.workspace)) warnings.push('Claude did not return a workspace file list. Only files referenced in the conversation could be checked.');
  if (!raw.current_leaf_message_uuid && raw.chat_messages.some(m => m.parent_message_uuid)) {
    warnings.push('Claude did not identify a selected branch. The archive may contain alternate replies.');
  } else if (raw.current_leaf_message_uuid && conversation.turns.length) {
    const start = raw.chat_messages.find(m => m.uuid === raw.current_leaf_message_uuid);
    const byId = new Map(raw.chat_messages.map(m => [m.uuid, m]));
    const visited = new Set();
    let node = start;
    while (node && !visited.has(node)) {
      visited.add(node);
      const parent = node.parent_message_uuid;
      if (!parent || parent === '00000000-0000-0000-0000-000000000000' ||
          parent === '00000000-0000-4000-8000-000000000000') return result;
      node = byId.get(parent);
    }
    warnings.push('Claude did not return an intact message chain.');
  }
  return result;
}

function gemini(raw, source, warnings) {
  for (const round of raw.rounds) {
    const candidates = round[3]?.[0];
    const chosen = round[3]?.[3];
    if (chosen && Array.isArray(candidates)) {
      const selected = candidates.find(c => c?.[0] === chosen);
      if (selected) round[3][0] = [selected];
    }
  }
  const result = format.geminiNormalize.normalize([raw.rounds], { title: source.title });
  const expected = new Set(raw.rounds.filter(r => r[2]?.[0]?.[0]).map(r => r[0][1]));
  if (result.conversation.turns.filter(t => t.role === 'human').length < expected.size) {
    warnings.push('Some Gemini prompts could not be decoded.');
  }
  return result;
}

export function normalize(raw, source, visible) {
  const warnings = [];
  if (visible) {
    warnings.push('Visible text only. Earlier messages, formatting and files may be absent.');
    return { warnings, items: [], conversation: { title: source.title, sourceLLM: source.service,
      turns: raw.turns.map(t => turn(t.role, t.text)), artifacts: [] } };
  }
  const result = source.service === 'Claude' ? claude(raw, warnings)
    : source.service === 'Gemini' ? gemini(raw, source, warnings) : chatgpt(raw, warnings);
  const { conversation, binaryAttachmentRefs, imageRefs } = result;
  const items = [];
  for (const { turnIndex, blockIndex, ref } of imageRefs) {
    const block = conversation.turns[turnIndex].blocks[blockIndex];
    items.push({ target: block, index: turnIndex, id: ref.fileUuid || ref.fileId, name: block.name || 'image',
      path: ref.path, preview: ref.url, image: true });
  }
  const urls = new Map(binaryAttachmentRefs.map(r => [conversation.turns[r.turnIndex].attachments[r.attIndex], r.url]));
  conversation.turns.forEach((t, index) => {
    for (const att of t.attachments) {
      if (att.category === 'text' && !att.fileUuid && !att.path && att.text) continue;
      items.push({ target: att, index, id: att.fileUuid, name: att.fileName || 'file',
        path: att.sandboxPath || att.path, preview: urls.get(att) || att.preview,
        messages: (att.sandboxMessageIds || [att.sandboxMessageId]).slice().reverse() });
    }
  });
  return { conversation, items, warnings };
}

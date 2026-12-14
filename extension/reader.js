// Chrome serializes this function into the isolated world of one tab. Keep it
// self contained. The session never leaves this closure or its own origin.
export function installReader(source, channel) {
  const { origin, path, id, service } = source;
  const matches = () => location.origin === origin && location.pathname === path;
  const sites = { ChatGPT: 'https://chatgpt.com', Claude: 'https://claude.ai', Gemini: 'https://gemini.google.com' };
  const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value);
  if (!matches() || sites[service] !== origin || !safeId(id)) return false;

  const timer = setTimeout(stopListening, 10000);
  function stopListening() {
    clearTimeout(timer);
    chrome.runtime.onConnect.removeListener(connect);
  }
  function connect(port) {
    if (port.name !== channel || port.sender?.id !== chrome.runtime.id ||
        port.sender.url?.split('?')[0] !== chrome.runtime.getURL('export.html')) return;
    stopListening();
    const controller = new AbortController();
    let bearer, organization;
    port.onDisconnect.addListener(() => {
      controller.abort();
      bearer = undefined;
    });

    // Never use a document base URL, a link from message text or a redirect
    // as the destination of a session-authenticated request.
    async function request(route, body) {
      const url = new URL(route, origin);
      if (!matches() || url.origin !== origin || url.username || url.password) throw Error();
      const headers = {};
      if (bearer && service === 'ChatGPT' && url.pathname.startsWith('/backend-api/')) {
        headers.authorization = 'Bearer ' + bearer;
      }
      const res = await fetch(url.href, {
        method: body ? 'POST' : 'GET', body, headers,
        mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
        cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)])
      });
      if (!res.ok) throw Object.assign(Error(), { status: res.status });
      return res;
    }
    const json = async route => (await request(route)).json();

    async function chatgpt() {
      const session = await json('/api/auth/session');
      if (typeof session.accessToken !== 'string' || !session.accessToken) throw Error();
      bearer = session.accessToken;
      const base = '/backend-api/conversations/' + id + '?num_turns=100';
      let page;
      try {
        page = await json(base);
        if (!Array.isArray(page.messages)) throw Error();
      } catch (error) {
        if (error.status === 429) throw error;
        const tree = await json('/backend-api/conversation/' + id);
        if (!tree.mapping || (tree.conversation_id && tree.conversation_id !== id)) throw Error();
        return tree;
      }
      const newest = page;
      const pages = [];
      const cursors = new Set();
      if (page.page_info?.has_next_page) throw Error();
      while (true) {
        if (page.conversation_id && page.conversation_id !== id) throw Error();
        if (!Array.isArray(page.messages) || !page.messages.length) throw Error();
        pages.push(page.messages);
        if (!page.page_info?.has_previous_page) break;
        const cursor = page.page_info.start_cursor;
        if (!cursor || cursors.has(cursor)) throw Error();
        cursors.add(cursor);
        page = await json(base + '&before=' + encodeURIComponent(cursor));
      }
      return { title: newest.title, create_time: newest.create_time, update_time: newest.update_time,
        default_model_slug: newest.default_model_slug, messages: pages.reverse().flat(),
        unverified: page.page_info?.has_previous_page !== false };
    }

    async function claude() {
      const orgs = await json('/api/organizations');
      for (const org of orgs) {
        if (!safeId(org.uuid)) continue;
        const root = '/api/organizations/' + org.uuid;
        let chat;
        try {
          chat = await json(root + '/chat_conversations/' + id + '?tree=True&rendering_mode=messages&render_all_tools=true');
        } catch (error) {
          if ([403, 404].includes(error.status)) continue;
          throw error;
        }
        if (!Array.isArray(chat.chat_messages) || (chat.uuid && chat.uuid !== id)) throw Error();
        organization = root;
        try {
          const files = await json(root + '/conversations/' + id + '/wiggle/list-files');
          chat.workspace = Array.isArray(files) ? files : files?.files_metadata ?? files?.files;
        } catch (error) {
          // Chats without a workspace return 404 from list-files.
          chat.workspace = error.status === 404 ? [] : null;
        }
        return chat;
      }
      throw Error();
    }

    async function gemini() {
      const script = Array.from(document.scripts).find(s => !s.src && /"SNlM0e"\s*:/.test(s.textContent));
      const at = script?.textContent.match(/"SNlM0e"\s*:\s*"([^"]+)"/)?.[1];
      if (!at) throw Error();
      const prefix = path.match(/^\/u\/\d+/)?.[0] || '';
      const endpoint = prefix + '/_/BardChatUi/data/batchexecute?rpcids=hNvQHb&rt=c';
      const rounds = [], cursors = new Set();
      let cursor = null;
      do {
        const args = JSON.stringify(['c_' + id, 30, cursor, 1, [1], [4], null, 1]);
        const body = new URLSearchParams({ at, 'f.req': JSON.stringify([[['hNvQHb', args, null, 'generic']]]) });
        const response = await (await request(endpoint, body)).text();
        let data;
        for (const line of response.split('\n')) {
          if (!line.trimStart().startsWith('[')) continue;
          const frame = JSON.parse(line).find(f => f[0] === 'wrb.fr' && f[1] === 'hNvQHb');
          if (frame?.[2]) { data = JSON.parse(frame[2]); break; }
        }
        if (!Array.isArray(data?.[0]) || !data[0].length || data.length < 2) throw Error();
        for (const round of data[0]) {
          if (round?.[0]?.[0] !== 'c_' + id) throw Error();
          rounds.push(round);
        }
        cursor = data[1];
        if (cursor && (typeof cursor !== 'string' || cursors.has(cursor))) throw Error();
        cursors.add(cursor);
      } while (cursor);
      return { rounds };
    }

    async function file(item) {
      const key = item.id;
      const routes = [];
      if (service === 'ChatGPT' && bearer) {
        let path = item.path;
        if (path) {
          try { path = decodeURIComponent(path); } catch { /* literal percent sign */ }
        }
        if (path && /^\/mnt\/data\//.test(path) && !path.split('/').includes('..') && !/[\\\0]/.test(path)) {
          for (const message of item.messages.filter(safeId)) {
            const query = new URLSearchParams({ download_intent: 'true', message_id: message, sandbox_path: path });
            routes.push('/backend-api/conversation/' + id + '/interpreter/download?' + query);
          }
        } else if (safeId(key)) {
          routes.push('/backend-api/files/download/' + key + '?inline=true&check_context_scopes_for_conversation_id=' + id,
            '/backend-api/files/download/' + key, '/backend-api/files/' + key + '/download?conversation_id=' + id);
        }
      }
      if (service === 'Claude' && organization) {
        if (safeId(key)) routes.push(organization + '/files/' + key + '/contents');
        if (/^\/mnt\/user-data\/(outputs|uploads)\/[^\\\0]+$/.test(item.path) && !item.path.split('/').includes('..')) {
          routes.push(organization + '/conversations/' + id + '/wiggle/download-file?path=' + encodeURIComponent(item.path));
        }
        if (item.preview) {
          const preview = new URL(item.preview, origin);
          if (preview.origin === origin && /^\/api\/(?:organizations\/)?[\w-]+\/files\/[\w-]+\/(preview|contents|download)$/.test(preview.pathname)) {
            routes.push(preview.href);
          }
        }
      }
      for (const route of routes) {
        try {
          let res;
          if (service === 'ChatGPT') {
            const metadata = await json(route);
            const url = new URL(metadata.download_url, origin);
            if (url.origin !== origin || !/^\/backend-api\/(?:estuary\/content|files\/[\w-]+\/content)$/.test(url.pathname)) continue;
            res = await request(url);
          } else res = await request(route);
          const mime = res.headers.get('content-type')?.split(';')[0] || '';
          if (/^text\/html/i.test(mime) && !/\.html?$/i.test(item.name)) continue;
          const bytes = new Uint8Array(await res.arrayBuffer());
          for (let i = 0; i < bytes.length; i += 384 * 1024) {
            let str = '';
            for (let j = i; j < Math.min(i + 384 * 1024, bytes.length); j += 8192) {
              str += String.fromCharCode(...bytes.subarray(j, j + 8192));
            }
            port.postMessage({ chunk: btoa(str) });
          }
          return { mime, preview: /\/preview(?:\?|$)/.test(route) };
        } catch (error) {
          if (error.status === 429 || controller.signal.aborted) throw error;
        }
      }
      throw Error();
    }

    // A user-selectable fallback, limited to already rendered turns. No
    // requests, scrolling, page clicks, clipboard reads or script inspection.
    function visible() {
      const selectors = {
        ChatGPT: ['[data-message-author-role="user"]', '[data-message-author-role="assistant"]'],
        Claude: ['[data-testid="user-message"]', '.font-claude-response, [data-testid="assistant-message"]'],
        Gemini: ['user-query', 'model-response']
      }[service];
      const turns = [];
      for (const node of document.querySelectorAll(selectors.join(', '))) {
        if (node.parentElement?.closest(selectors.join(', ')) || node.closest('[hidden], [aria-hidden=true]')) continue;
        const body = node.querySelector('.query-text, message-content, .whitespace-pre-wrap') || node;
        const text = body.innerText?.trim();
        if (text) turns.push({ role: node.matches(selectors[0]) ? 'human' : 'assistant', text });
      }
      return { turns };
    }

    let started = false;
    port.onMessage.addListener(async msg => {
      try {
        if (!matches()) throw Error();
        let summary = {};
        if (msg.kind === 'file' && started) {
          summary = await file(msg);
        } else if (!started && ['history', 'visible'].includes(msg.kind)) {
          started = true;
          const history = msg.kind === 'visible' ? visible() : await ({ ChatGPT: chatgpt, Claude: claude, Gemini: gemini })[service]();
          const data = JSON.stringify(history);
          for (let i = 0; i < data.length; i += 512 * 1024) {
            port.postMessage({ chunk: data.slice(i, i + 512 * 1024) });
          }
        } else throw Error();
        if (!matches()) throw Error();
        port.postMessage({ ok: true, ...summary });
      } catch (error) {
        // Never send exception details, account data, signed URLs or headers.
        if (!controller.signal.aborted) port.postMessage({ ok: false, limited: error.status === 429 });
      }
    });
  }
  chrome.runtime.onConnect.addListener(connect);
  return true;
}

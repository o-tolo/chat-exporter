# Chat Exporter

**English** · [Español](README.es.md)

Save a ChatGPT, Claude or Gemini conversation as a local ZIP with the transcript and available files. To continue in another service, start a new chat and attach the parts you want to share.

Chat Exporter is designed for Chrome 124 or later and compatible Chromium browsers. It uses your signed-in session and requires no build step, API key or separate subscription.

## Install

1. Download [chat-exporter-1.0.0.zip](dist/chat-exporter-1.0.0.zip) and extract it to a folder you can keep. If you already have the repository, use the [`extension/`](extension/) folder directly.
2. Open `chrome://extensions` in Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select the folder that directly contains `manifest.json`. [Chrome's installation guide](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked) shows this step.
4. Pin Chat Exporter from the extensions menu for quick access.

Keep the folder in place. Updates are manual. To uninstall, click **Remove** on the extensions page. Read the [security review and test scope](SECURITY.md) before exporting sensitive chats.

## Export a conversation

1. Sign in at `chatgpt.com`, `claude.ai` or `gemini.google.com`. Open a saved conversation, wait for the reply to finish and click the Chat Exporter icon.
2. Choose what to include in the new tab.
   - **Conversation and files** requests the history and available files using your signed-in session. For Gemini, Chrome may ask for access to four Google file hosts. If you decline, you can still export the transcript.
   - **Visible text only** reads messages currently loaded on the page. It makes no network requests and skips attachments. Load earlier messages first if you need them.
3. Click **Prepare export**. Keep both tabs open and leave the chat unchanged. Review the turn count, **File list** and any warnings. Use **Add local files** to include missing originals or other context. The original warnings stay in the report.
4. Click **Download ZIP** and confirm the download finished. Use **Copy prompt** before closing the export tab or find the same prompt in `START HERE.txt` later.

## Continue in another chat

**The ZIP is unencrypted.** It may contain private messages, tool output, code and active HTML. Review the files as plain text before sharing them.

1. Extract the ZIP. Check the first and last messages in `conversation.md`. Review `manifest.json` for file names, sizes, statuses and warnings.
2. In a new chat, attach `conversation.md`, `manifest.json` and the files you want to share. If the service cannot read Markdown, paste the text. Long conversations may exceed the new model's context limit.
3. Paste the suggested prompt and tell the new assistant what to do next.

The ZIP also contains `conversation.json` with structured messages and relative file paths. Depending on the conversation, you may find images in `images/`, attachments in `files/`, reconstructed artifacts in `artifacts/` and files you added in `supplemental/`.

## Coverage and limits

| Service | Included when available | Possible gaps |
| --- | --- | --- |
| ChatGPT | Regular and custom GPT chats, uploads, generated images, Code Interpreter files, canvas documents and reports | Expired files, files on external hosts, unsaved side panels and unsupported media |
| Claude | Messages, pasted text, original uploads, previews, artifacts and workspace files | Older uploads with only extracted text, separate projects and some hosted artifacts |
| Gemini | Chats across signed-in accounts, images, downloadable documents, Canvas and reports | Re-encoded images, inaccessible Google files, unrecognized attachment types and embedded apps |

Chat Exporter exports one saved chat at a time. It generally follows the selected branch or latest edit. Claude's workspace may include files from other branches of the same chat. Shared links, unsaved chats, account memory and private model state are outside the export.

The extension uses undocumented website interfaces. A site change can break an export or leave out content without warning. A `saved` status means the service returned file data. It does not guarantee an exact copy of the original. Check files marked `preview`, `extracted text`, `size differs` or `missing`.

If the history fails to load, reload the chat and reopen Chat Exporter from the toolbar. You can also try **Visible text only**. The ZIP must be smaller than 4 GiB and contain at most 65,534 entries, including the transcript and metadata. Browser memory may run out sooner.

## Verify the package and run tests

From the repository root, verify the existing package **before rebuilding it**. These commands require `sha256sum` and `unzip`.

```sh
sha256sum --check dist/SHA256SUMS
unzip -t dist/chat-exporter-1.0.0.zip
```

The checksums detect changes relative to a trusted copy of `dist/SHA256SUMS`. They do not authenticate the publisher.

The offline tests passed with Node.js 22.19.0, npm and Python 3. No npm dependencies are required.

```sh
npm test
```

To rebuild from `extension/`, run `npm run package`. The [packaging script](tools/package.js) replaces both the release ZIP and `dist/SHA256SUMS`.

[MIT license](LICENSE) · [Upstream attribution](extension/NOTICE.txt) · [Original Git blob IDs](review/upstream-blobs.txt)

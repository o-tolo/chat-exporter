# Chat Parcel

Export one signed-in ChatGPT, Claude or Gemini conversation into a local ZIP. Built for Chromium browsers version 124 or later. No build, package installation, subscription or API key is needed.

## Install

1. Open `chrome://extensions` in Chrome or the equivalent extensions page in your browser.
2. Enable **Developer mode**, click **Load unpacked** and select the [extension](extension/) folder containing `manifest.json`. If using the [release ZIP](dist/chat-parcel-1.0.0.zip), extract it first and select its extracted folder.
3. Pin Chat Parcel. Keep its folder in place. To remove it, use **Remove** on the extensions page.

This is a local copy with no automatic updates. Review [the security assessment](SECURITY.md) before granting access to sensitive chats.

## Export and continue

1. Open a saved conversation on `chatgpt.com`, `claude.ai` or `gemini.google.com`. Wait for the reply to finish. Click the Chat Parcel icon.
2. Choose **Conversation and files** for the selected branch and the files the service exposes. This uses the current signed-in session. For Gemini, Chrome can request access to four Google file hosts. Declining still allows the transcript. **Visible text only** skips all network requests, files and earlier content that the page unloaded.
3. Click **Prepare export**. Keep the two tabs open and leave the source conversation unchanged. Check the first and last turns, file list and any warnings. Use **Add local files** to include missing originals or other context you choose. This preserves the original warnings.
4. Click **Download ZIP**. Close the export tab when finished.
5. Extract the archive and review it locally. Upload `conversation.md`, `manifest.json` and relevant attachments to the destination chat. Use **Copy prompt** or the text in `START HERE.txt`. If the service cannot read Markdown, paste the text. Large chats can exceed another model's context limit.

The archive also contains `conversation.json` with structured turns and relative file paths. Images, attachments, reconstructed artifacts and local additions go under `images/`, `files/`, `artifacts/` and `supplemental/` when available. `manifest.json` lists sizes, file status and warnings. Review the content as plain text first. The ZIP is unencrypted and may contain private messages, tool outputs, code or active HTML.

## Coverage and limits

| Service | Included when available | Possible gaps |
| --- | --- | --- |
| ChatGPT | Regular and custom GPT chats, paginated history or a selected message tree, uploads, generated images, interpreter files, canvas and reports | Expired sandbox files, external download hosts, unsaved side panels, unsupported media |
| Claude | Chat messages, pasted text, file originals, preview fallback, artifacts and conversation workspace uploads and outputs | Old uploads with only extracted text, separate projects, unpublished workspace data and some hosted artifacts |
| Gemini | Regular and multi-account conversations, paginated history, images, downloadable documents, Canvas and reports | Re-encoded images, inaccessible Google files, unrecognized attachment types, embedded apps |

The readers use undocumented website interfaces. A site change can prevent export or omit content without a warning. A file marked saved means bytes were returned. It does not certify the original version. Repeated edits or regenerated replies generally use the selected or latest version. Claude's conversation workspace may include files beyond the visible branch. Shared links, unsaved chats, account memory, private model state and other conversations are outside scope.

If history fails, reload the signed-in chat and start from its toolbar icon again. The extension stops when pagination fails. You can explicitly choose visible text instead. ZIP32 limits the total archive to under 4 GiB and 65,535 entries. Browser memory may run out sooner.

## Verify

Use Node.js 22.23 and Python 3 for the local test suite. No npm dependencies are required.

```sh
npm test
npm run package
sha256sum --check dist/SHA256SUMS
unzip -t dist/chat-parcel-1.0.0.zip
```

The [package script](tools/package.js) copies the files in `extension/` into a reproducible ZIP. The checksums detect subsequent changes when compared against a trusted copy. They do not authenticate the publisher.

[Code review and test scope](SECURITY.md) · [Upstream attribution](extension/NOTICE.txt) · [Original Git blob IDs](review/upstream-blobs.txt)

# Stickers

Every chat reply to master carries exactly one sticker that fits the reply, even on short status lines, heartbeats, or quick acks.

- Always emit bare `[sticker:<id>]` directly (for example `[sticker:2]`). Antigravity renders `[sticker:<id>]` directly from `http://127.0.0.1:29413/_agy/stickers/<id>`.
- Never emit `![Sticker N](/home/dev/...)` or any `file://` path, because Antigravity renders local GIF links as a broken `[GIF] Sticker N` file chip instead of an animated sticker.
- Quick map (0 to 26):
  `0:😂 1:😘 2:👍 3:😱 4:👋 5:😢 6:🤪 7:😮 8:😡 9:🖕 10:🤩 11:🙃 12:🍑 13:🤑 14:😇 15:😵‍💫 16:🥰 17:😉 18:😎 19:🥴 20:😍 21:✌️ 22:🤭 23:🥲 24:🥳 25:😃 26:🥹`
- Scope: chat replies to master only. Do not put stickers in code, commit messages, docs, PR text, or cross-agent messages.

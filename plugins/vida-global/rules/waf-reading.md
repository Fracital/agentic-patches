# WAF-safe reading and shell habits

The upstream provider for this session sits behind an Aliyun WAF that returns HTTP 405 on ordinary
dev tool calls. It pattern-matches on raw payload substrings, not on meaning, so a normal shell
command can be rejected for looking like an attack. The proxy now winds back the flagged arguments
and retries, and it appends a hidden note to the model. Those are safety nets, not a fix.

The fix is to keep the trigger substrings out of tool call payloads in the first place. The patterns
the WAF matches are listed below in words, not written literally, so this file does not itself trip
the filter. Keep it that way when editing.

## Patterns the WAF matches

1. The absolute path segment of the system configuration directory.
2. The absolute path segment of the process filesystem directory.
3. The remote-login shell word followed by whitespace.
4. The HTTP transfer tool word followed by whitespace.
5. The second HTTP transfer tool word followed by whitespace.
6. The network listener word followed by whitespace.
7. The permission-change word followed by whitespace.
8. The ownership-change word followed by whitespace.
9. The recursive force-delete word followed by whitespace and the force flag.
10. The file-dump builtin followed by whitespace and an absolute path.
11. The dynamic evaluation builtin followed by an open parenthesis.
12. An opening script tag.
13. A SQL injection union-select phrase.
14. A semicolon followed by whitespace and a word.
15. Two ampersands.
16. Two pipe characters.
17. A dollar sign followed by an open parenthesis.
18. A backtick character.

## Rules

1. Read files in windows of 120 lines or fewer with read_file, never a whole source file.
2. Do not use the file-dump builtin on an absolute path. Use sed -n with a line range, or read_file.
3. One command per run_command call. Do not chain commands with semicolons or with double ampersands.
4. No command substitution and no backticks inside shell commands. Use pipes and literal paths.
5. Send long command output to a scratch file, then grep only the lines that matter.
6. Never dump a whole JSON document, HTML page, or minified bundle into stdout. Print key names,
   counts, and shapes instead.
7. Keep the words in patterns 3 through 10 out of shell command text where the command is the point.
   Put the host or path in a literal argument and grep the result, so the flag word is not adjacent
   to whitespace in the payload.
8. Never print a raw system configuration or process filesystem file. Extract the single field needed
   with awk, or summarize it in a short script.
9. Keep semicolons out of plan text, replies, and commit messages. Use plain sentences with file
   basenames and line numbers.
10. Avoid the dynamic evaluation builtin and the script tag in any payload that reaches the provider.

## Why

Every one of these rules exists because a specific payload was rejected with HTTP 405 and had to be
wound back by the proxy. Rule 7 and rule 9 in particular stop the assistant from reading its own
output back into the conversation, which is how a shell transcript becomes a WAF hit.

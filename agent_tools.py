#!/usr/bin/env python3
"""Sandboxed tool layer for ``agent.py``.

Holds the path sandbox, the secret denylist and the four filesystem/command
tools the driven model may call, plus their OpenRouter tool specs. Split out of
``agent.py`` to keep that file under the 300-line cap; nothing else imports it.

Security invariants enforced here, not in prompt text:

* ``safe_path`` rejects paths outside the project root **and** every dotenv
  file, so no tool can reach a live credential.
* ``tool_run_command`` refuses shell metacharacters and strips
  ``OPENROUTER_*`` from the child environment.
* ``tool_write_file`` refuses content that looks like a credential.
"""

import os
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent

COMMAND_TIMEOUT = 120
MAX_OUTPUT_CHARS, MAX_FILE_CHARS, MAX_LISTING = 8000, 60000, 600

SKIP_DIRS = {"node_modules", ".git", "dist", "agent_runs", ".venv", "__pycache__"}
ALLOWED_COMMANDS = {
    "npm", "npx", "node", "python", "python3", "py", "pip", "git",
    "ls", "dir", "cat", "type", "echo", "grep", "findstr", "where", "vite",
}

# Dotenv files are never readable, writable or listable. `.env.example` is a
# committed template with no real values, so it stays visible.
ENV_ALLOWED_NAMES = {".env.example"}
SHELL_METACHARS = set("&|;<>$`()\n\r")
CREDENTIAL_RE = re.compile(r"sk-or-|sk-ant-|sk-[A-Za-z0-9]{20,}|OPENROUTER_[A-Z_]*KEY\s*=",
                           re.IGNORECASE)
SECRET_ENV_MARKERS = ("KEY", "TOKEN", "SECRET", "PASSWORD")


def is_secret_name(name):
  """True when a filename is a secret-bearing dotenv file.

  @param {str} name - Bare filename, no directory part.
  @returns {bool} True for `.env` and `.env.<anything>` except `.env.example`.
  """
  lowered = name.lower()
  if lowered in ENV_ALLOWED_NAMES:
    return False
  return lowered == ".env" or lowered.startswith(".env.")


def secret_values():
  """Collect live credential values from the environment, for leak checks.

  @returns {list<str>} Non-trivial values of key/token/secret-ish env vars.
  """
  return [value for name, value in os.environ.items()
          if any(marker in name.upper() for marker in SECRET_ENV_MARKERS)
          and isinstance(value, str) and len(value.strip()) >= 12]


def safe_path(relative):
  """Resolve a model-supplied path, rejecting escapes and secret files.

  @param {str} relative - Project-relative path from a tool call.
  @returns {Path} The resolved absolute path inside the project root.
  @throws {ValueError} If the path is empty, escapes the root, or names a
    dotenv file holding credentials.
  """
  if not str(relative or "").strip():
    raise ValueError("path must be a non-empty string")
  candidate = (ROOT / str(relative).strip()).resolve()
  if not candidate.is_relative_to(ROOT):
    raise ValueError("path escapes the project root: %s" % relative)
  if is_secret_name(candidate.name):
    raise ValueError("path is denied: dotenv files hold credentials and are "
                     "off-limits to every tool: %s" % relative)
  return candidate


def truncate(text, limit):
  """Clip text to a character budget, noting how much was dropped.

  @param {str} text - Text to clip.
  @param {int} limit - Maximum characters to keep.
  @returns {str} The clipped text, with a note when anything was dropped.
  """
  if len(text) <= limit:
    return text
  return text[:limit] + "\n... [truncated %d chars]" % (len(text) - limit)


def tool_write_file(args):
  """Write a UTF-8 file inside the sandbox, creating parent directories.

  Refuses content that looks like a credential so a key that reached the
  transcript by any route cannot be written into a bundled file.

  @param {dict} args - Tool arguments: `path`, `content`.
  @returns {str} Confirmation line with the relative path and line count.
  @throws {ValueError} On a denied path, non-string content, or credential-like
    content.
  """
  target, content = safe_path(args.get("path", "")), args.get("content", "")
  if not isinstance(content, str):
    raise ValueError("content must be a string")
  if CREDENTIAL_RE.search(content) or any(value in content for value in secret_values()):
    raise ValueError("refusing to write %s: content looks like an API key or "
                     "credential. Secrets belong only in the gitignored .env, "
                     "never in a tracked file." % args.get("path"))
  target.parent.mkdir(parents=True, exist_ok=True)
  target.write_text(content, encoding="utf-8", newline="\n")
  return "wrote %s (%d lines)" % (target.relative_to(ROOT).as_posix(),
                                  len(content.splitlines()))


def tool_read_file(args):
  """Read a UTF-8 file from inside the sandbox, truncated to the read budget.

  @param {dict} args - Tool arguments: `path`.
  @returns {str} File text, clipped to MAX_FILE_CHARS.
  @throws {ValueError} On a denied path or a non-file target.
  """
  target = safe_path(args.get("path", ""))
  if not target.is_file():
    raise ValueError("not a file: %s" % args.get("path"))
  return truncate(target.read_text(encoding="utf-8", errors="replace"), MAX_FILE_CHARS)


def tool_list_files(args):
  """List project files under a directory, skipping build, vendor and secrets.

  @param {dict} args - Tool arguments: optional `path`.
  @returns {str} Newline-separated project-relative paths.
  @throws {ValueError} On a denied path or a non-directory target.
  """
  base, found = safe_path(args.get("path") or "."), []
  if not base.is_dir():
    raise ValueError("not a directory: %s" % args.get("path"))
  for dirpath, dirnames, filenames in os.walk(base):
    dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
    for name in sorted(filenames):
      if is_secret_name(name):
        continue
      found.append(Path(dirpath, name).relative_to(ROOT).as_posix())
      if len(found) >= MAX_LISTING:
        return "\n".join(found) + "\n... [listing truncated]"
  return "\n".join(found) if found else "(no files)"


def child_environment():
  """Build a subprocess environment with the OpenRouter credential removed.

  @returns {dict} Copy of os.environ minus every `OPENROUTER_*` variable.
  """
  return {k: v for k, v in os.environ.items() if not k.startswith("OPENROUTER_")}


def tool_run_command(args, allow_any):
  """Run an allow-listed command in the project root with a hard 120s timeout.

  Shell metacharacters are rejected so an allow-listed head token cannot carry
  a chained command, and the child never sees `OPENROUTER_*`. Both hold even
  under `allow_any`, which only widens which single program may run.

  @param {dict} args - Tool arguments: `command`.
  @param {bool} allow_any - Skip the allow-list token check.
  @returns {str} Exit code plus captured stdout and stderr, clipped.
  @throws {ValueError} On an empty command, a metacharacter, or a command that
    is not allow-listed.
  """
  command = str(args.get("command", "")).strip()
  if not command:
    raise ValueError("command must be a non-empty string")
  bad = sorted(set(command) & SHELL_METACHARS)
  if bad:
    raise ValueError("command contains shell metacharacters %s; run one program "
                     "per call with no chaining, redirection or substitution"
                     % "".join(bad))
  head = command.split()[0].lower().lstrip("./").removesuffix(".exe")
  if not allow_any and head not in ALLOWED_COMMANDS:
    raise ValueError("command '%s' is not allow-listed; allowed: %s"
                     % (head, sorted(ALLOWED_COMMANDS)))
  try:
    done = subprocess.run(command, shell=True, cwd=str(ROOT), capture_output=True,
                          text=True, timeout=COMMAND_TIMEOUT, errors="replace",
                          env=child_environment())
  except subprocess.TimeoutExpired:
    return "exit_code=timeout after %ds\ncommand: %s" % (COMMAND_TIMEOUT, command)
  return truncate("exit_code=%d\n--- stdout ---\n%s\n--- stderr ---\n%s"
                  % (done.returncode, done.stdout, done.stderr), MAX_OUTPUT_CHARS)


TOOL_SPECS = [
    ("write_file", "Create or overwrite a UTF-8 text file inside the project root. "
     "Never write a credential; dotenv paths are refused.",
     {"path": "Project-relative file path.", "content": "Full file contents."},
     ["path", "content"]),
    ("read_file", "Read a UTF-8 text file inside the project root. Dotenv files "
     "are refused.",
     {"path": "Project-relative file path."}, ["path"]),
    ("list_files", "List project files under a directory, skipping vendor folders.",
     {"path": "Project-relative directory."}, []),
    ("run_command", "Run one build or inspection command in the project root (120s "
     "cap). No shell chaining, redirection or substitution.",
     {"command": "Single command, e.g. 'npm run build'."}, ["command"]),
    ("finish", "End the milestone and report results in the required format.",
     {"report": "The Task Result report."}, ["report"]),
]

TOOLS = [{"type": "function", "function": {
    "name": name, "description": description, "parameters": {
        "type": "object", "required": required,
        "properties": {k: {"type": "string", "description": v} for k, v in props.items()},
    }}} for name, description, props, required in TOOL_SPECS]


def dispatch(name, args, allow_any):
  """Execute one tool call by name and return its textual result.

  @param {str} name - Tool name from the model's tool call.
  @param {dict} args - Parsed tool arguments.
  @param {bool} allow_any - Whether the run_command allow-list is disabled.
  @returns {str} The tool's textual result.
  @throws {ValueError} On an unknown tool name or a rejected argument.
  """
  if name == "run_command":
    return tool_run_command(args, allow_any)
  handler = {"write_file": tool_write_file, "read_file": tool_read_file,
             "list_files": tool_list_files}.get(name)
  if handler is None:
    raise ValueError("unknown tool: %s" % name)
  return handler(args)

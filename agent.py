#!/usr/bin/env python3
"""Autonomous milestone build agent for Lumenwild.

Drives an OpenRouter-hosted model through the milestones in ``skills/output.md``
using a small sandboxed tool set. Stdlib plus the ``openai`` package only. The
API key is read from the gitignored ``.env`` and is never printed.

Usage: ``python agent.py [--milestone N] [--tier cheap|best]``
"""

import argparse
import json
import os
import sys

try:
    from openai import OpenAI
except ImportError:  # pragma: no cover - environment guard
    sys.exit("agent.py requires the 'openai' package: pip install openai")

# Sandboxed tool layer (path denylist, command guards, write-content checks).
from agent_tools import ROOT, MAX_OUTPUT_CHARS, TOOLS, dispatch, truncate

RUNS_DIR, ENV_PATH = ROOT / "agent_runs", ROOT / ".env"
BASE_URL = "https://openrouter.ai/api/v1"

MAX_STEPS, PHYSICS_MILESTONE, PHYSICS_MAX_STEPS = 40, 2, 60
REPEAT_ERROR_LIMIT, MAX_DOC_CHARS = 3, 24000

MILESTONES = [
    ("Milestone 0: Repository and runtime audit",
     "Determine framework, entry point, build and dev commands, the existing model "
     "client, env-var names, persistence and current errors. Do not implement gameplay "
     "until the project runs or the blocker is documented."),
    ("Milestone 1: Original world prototype",
     "World seed, deterministic terrain generation, material definitions, chunking, "
     "basic rendering, camera controls, loading and error states."),
    ("Milestone 2: Player interaction",
     "Movement, gravity, swept-AABB collision, targeting, interaction with one or two "
     "materials, and a simple controls overlay."),
    ("Milestone 3: Simulation systems",
     "Resource collection, Lumen energy state, day cycle, world updates, save/restore "
     "of edits only."),
    ("Milestone 4: Agent/API integration",
     "Optional model-powered lore behind the server route; never required to move or "
     "render."),
    ("Milestone 5: Polish",
     "Performance, UI, error handling, accessibility, loading, mobile support, docs."),
]


def load_env(path):
    """Load KEY=value pairs from a .env file; real os.environ values win."""
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[7:].lstrip()
        key, _, value = line.partition("=")
        key, value = key.strip(), value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        if key:
            os.environ.setdefault(key, value)


def build_ladder(tier):
    """Return the de-duplicated model escalation ladder for a tier, best first."""
    suffix = "_BEST" if tier == "best" else ""
    ladder = [os.environ.get("OPENROUTER_MODEL" + suffix, "")]
    ladder += os.environ.get("OPENROUTER_MODEL%s_FALLBACKS" % suffix, "").split(",")
    ladder.append(os.environ.get("OPENROUTER_MODEL_HARD", ""))
    out = []
    for model in (m.strip() for m in ladder):
        if model and model not in out:
            out.append(model)
    return out


def read_doc(relative):
    """Read a project document for the system prompt, tolerating absence."""
    path = ROOT / relative
    if not path.is_file():
        return "(%s is missing)" % relative
    return truncate(path.read_text(encoding="utf-8", errors="replace"), MAX_DOC_CHARS)


def build_system_prompt(name, goal):
    """Compose the system prompt from the skills, the contract and the milestone."""
    return "\n\n".join([
        "You are the Lumenwild build agent. Work only through the provided tools, only "
        "inside the project root, in small reversible edits. Read a file before editing "
        "it. Run `npm run build` after meaningful changes and report the exact result. "
        "Never write a secret into a tracked file; nothing under src/ may read .env or "
        "reference server/. Call finish once, with the Task Result report, when the "
        "milestone is done or blocked.",
        "ACTIVE MILESTONE\n%s\n%s" % (name, goal),
        "=== skills/output.md ===\n" + read_doc("skills/output.md"),
        "=== skills/memory.md ===\n" + read_doc("skills/memory.md"),
        "=== CONTRACT.md (authoritative) ===\n" + read_doc("CONTRACT.md"),
    ])


def transcript_path(index):
    """Pick the next agent_runs transcript for a milestone using a plain counter."""
    RUNS_DIR.mkdir(parents=True, exist_ok=True)
    run = len(list(RUNS_DIR.glob("milestone-%d-run-*.jsonl" % index))) + 1
    return RUNS_DIR / ("milestone-%d-run-%03d.jsonl" % (index, run))


def append_jsonl(path, record):
    """Append one JSON record to the transcript file."""
    with path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(record, ensure_ascii=False) + "\n")


def handle_call(call, step, i, log, messages, allow_any):
    """Run one tool call, append the tool reply, and report (finished, failed, sig)."""
    call_id = call.id or "call_%d_%d" % (step, i)
    name = call.function.name
    try:
        args = json.loads(call.function.arguments or "{}")
        if not isinstance(args, dict):
            raise ValueError("arguments must be a JSON object")
    except ValueError as exc:  # includes json.JSONDecodeError
        result, failed = ("ERROR: could not parse arguments for %s: %s. Resend this "
                          "tool call with strictly valid JSON arguments." % (name, exc)), True
    else:
        if name == "finish":
            report = str(args.get("report", "")).strip() or "(no report supplied)"
            append_jsonl(log, {"step": step, "event": "finish", "report": report})
            print("\n[agent] milestone finished\n" + report)
            return True, False, ""
        try:
            result, failed = dispatch(name, args, allow_any), False
        except Exception as exc:
            result, failed = "ERROR: %s" % exc, True
    messages.append({"role": "tool", "tool_call_id": call_id, "name": name,
                     "content": truncate(result, MAX_OUTPUT_CHARS)})
    append_jsonl(log, {"step": step, "role": "tool", "name": name, "failed": failed,
                       "content": truncate(result, 2000)})
    return False, failed, ("%s:%s" % (name, result[:160]) if failed else "")


def run_milestone(index, ladder, allow_any):
    """Drive one milestone to completion, escalating models on repeated failure."""
    name, goal = MILESTONES[index]
    max_steps = PHYSICS_MAX_STEPS if index == PHYSICS_MILESTONE else MAX_STEPS
    log = transcript_path(index)
    client = OpenAI(base_url=BASE_URL, api_key=os.environ["OPENROUTER_API_KEY"])
    messages = [
        {"role": "system", "content": build_system_prompt(name, goal)},
        {"role": "user", "content": "Begin %s. Audit the repository first, then "
                                    "implement, then verify with a build." % name},
    ]
    append_jsonl(log, {"event": "start", "milestone": index, "models": ladder,
                       "max_steps": max_steps})
    tier, signature, streak = 0, "", 0

    for step in range(1, max_steps + 1):
        model = ladder[tier]
        try:
            reply = client.chat.completions.create(model=model, messages=messages,
                                                   tools=TOOLS, tool_choice="auto")
        except Exception as exc:  # outage, 429, unknown model id
            append_jsonl(log, {"step": step, "model": model, "event": "model_error",
                               "error": str(exc)[:600]})
            if tier + 1 >= len(ladder):
                print("[agent] all models exhausted at step %d" % step)
                return 1
            tier += 1
            print("[agent] model error on %s; escalating to %s" % (model, ladder[tier]))
            continue

        message = reply.choices[0].message
        calls = list(message.tool_calls or [])
        entry = {"role": "assistant", "content": message.content or ""}
        if calls:
            entry["tool_calls"] = [
                {"id": c.id or "call_%d_%d" % (step, i), "type": "function",
                 "function": {"name": c.function.name,
                              "arguments": c.function.arguments or "{}"}}
                for i, c in enumerate(calls)]
        messages.append(entry)
        append_jsonl(log, dict(entry, step=step, model=model))

        if not calls:
            messages.append({"role": "user", "content": "Continue using tools, or call "
                                                        "finish with the report."})
            continue

        for i, call in enumerate(calls):
            done, failed, sig = handle_call(call, step, i, log, messages, allow_any)
            if done:
                print("[agent] transcript: %s" % log.relative_to(ROOT).as_posix())
                return 0
            streak = streak + 1 if failed and sig == signature else (1 if failed else 0)
            signature = sig
            if streak >= REPEAT_ERROR_LIMIT and tier + 1 < len(ladder):
                tier, signature, streak = tier + 1, "", 0
                append_jsonl(log, {"step": step, "event": "escalate", "model": ladder[tier]})
                print("[agent] repeated tool failure; escalating to %s" % ladder[tier])

    append_jsonl(log, {"event": "step_limit", "max_steps": max_steps})
    print("[agent] step limit (%d) reached without finish" % max_steps)
    return 1


def main():
    """Parse arguments, validate configuration and run the requested milestone."""
    parser = argparse.ArgumentParser(description="Lumenwild autonomous build agent.")
    parser.add_argument("--milestone", type=int, default=0, help="milestone index",
                        choices=range(len(MILESTONES)))
    parser.add_argument("--tier", choices=("cheap", "best"), default=None,
                        help="model ladder (default: OPENROUTER_TIER)")
    parser.add_argument("--allow-any-command", action="store_true",
                        help="disable the run_command allow-list (unsafe)")
    args = parser.parse_args()

    load_env(ENV_PATH)
    if not os.environ.get("OPENROUTER_API_KEY", "").strip():
        print("[agent] OPENROUTER_API_KEY is not set; copy .env.example to .env")
        return 1
    tier = (args.tier or os.environ.get("OPENROUTER_TIER", "cheap")).strip().lower()
    if tier not in ("cheap", "best"):
        tier = "cheap"
    ladder = build_ladder(tier)
    if not ladder:
        print("[agent] no models configured for tier '%s'" % tier)
        return 1

    print("[agent] %s\n[agent] tier=%s ladder=%s\n[agent] root=%s"
          % (MILESTONES[args.milestone][0], tier, " -> ".join(ladder), ROOT))
    return run_milestone(args.milestone, ladder, args.allow_any_command)


if __name__ == "__main__":
    sys.exit(main())

# Memory Skill: Project and Agent Memory

## Purpose

Maintain a concise, durable record of the original world simulation project.

Memory must help a future agent continue work without repeatedly rediscovering:

- The project architecture
- The active world design
- The API configuration
- Completed milestones
- Known bugs
- Important constraints
- Pending tasks
- Decisions that should not be reversed casually

Do not store API keys, tokens, passwords, private user data, or complete secret
environment-variable values in memory.

## Memory Files

Use these files when they exist:

```text
memory/
├── project.md
├── architecture.md
├── world-design.md
├── api.md
├── decisions.md
├── bugs.md
├── progress.md
└── changelog.md
```

If the directory does not exist, create it.

Do not create duplicate memory files with slightly different names.

## `memory/project.md`

Record:

- Project name
- One-sentence description
- Current platform
- Current framework
- Current build tool
- Development command
- Build command
- Test or type-check command
- Main entry point
- Current milestone
- Date of last update

## `memory/architecture.md`

Record only stable architectural facts:

- Rendering library
- World representation
- Coordinate system
- Chunk or region dimensions
- Material/block representation
- Player representation
- Physics approach
- Persistence approach
- Server/API boundaries
- Important directory structure

## `memory/world-design.md`

Record the creative direction: an autonomous real-life society sim the
Leader watches. Real names for real things; Mojang-specific IP excluded.

Include:

- World name
- Tone
- Core player fantasy
- Terrain types
- Materials
- Energy/resource systems
- Creatures or NPCs
- Environmental cycles
- Player objectives
- Names that are approved
- Names or concepts that are prohibited

## `memory/api.md`

Record configuration without secrets.

Include:

- Provider name
- Client library
- Server or browser location
- Environment-variable name only
- Configured model name only if safe and non-secret
- Fallback behavior
- Request timeout
- Retry behavior
- Approximate request purpose

Never record:

- API keys
- Access tokens
- Authorization headers
- Full `.env` contents
- Private endpoint credentials

## `memory/decisions.md`

Record decisions that affect future implementation.

Each entry must include:

- Date
- Decision
- Reason
- Consequence

Do not delete old decisions. If a decision changes, add a new entry explaining
the change.

## `memory/bugs.md`

Track unresolved issues only.

Each bug should contain:

```markdown
## BUG-001 — Short title

- Status: open
- Severity: low / medium / high / blocker
- Location: `path/to/file`
- Reproduction: concise steps
- Expected: expected behavior
- Actual: actual behavior
- Suspected cause: if known
- Next step: smallest useful investigation
```

Remove or archive fixed bugs instead of leaving stale entries.

## `memory/progress.md`

Track milestone state. Only mark a task complete when it has been verified.

## `memory/changelog.md`

Append a short entry after each meaningful task:

```markdown
## YYYY-MM-DD

### Added

- ...

### Changed

- ...

### Fixed

- ...

### Verification

- Command: `[command]`
- Result: passed / failed / not run
```

Keep entries short. Do not paste full logs.

## Session Startup Procedure

At the beginning of a task:

1. Read `memory/project.md`.
2. Read `memory/progress.md`.
3. Read `memory/architecture.md`.
4. Read `memory/api.md`.
5. Read `memory/bugs.md`.
6. Inspect the actual codebase.
7. Treat source code as authoritative if memory is stale.
8. Update memory only after confirming facts.

## Session Shutdown Procedure

Before ending a task:

1. Record changed files.
2. Record commands that were run.
3. Record build, test, and type-check results.
4. Update milestone progress.
5. Add new bugs or update existing bugs.
6. Record architectural or product decisions.
7. Append a changelog entry.
8. Report any unverified assumptions.

## Required Agent Output

Every completed task must end with:

```markdown
## Task Result

### Summary

[Two or three sentences describing what changed.]

### Changed Files

- `path/to/file`
- `path/to/another-file`

### Verification

- Build: passed / failed / not run
- Tests: passed / failed / not run
- Type check: passed / failed / not run
- Manual check: passed / failed / not run

### API/Model

- Existing configuration reused: yes / no / not detected
- Model changed: yes / no
- Secret values exposed: no

### Memory Updated

- `memory/project.md`
- `memory/progress.md`
- `memory/changelog.md`

### Remaining Issues

- [issue or "None known"]
```

Do not omit verification status. Do not say "working" when the application was
not actually run or built.

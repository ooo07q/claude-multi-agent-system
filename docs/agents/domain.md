# Domain Docs

How the engineering skills should use this repo's domain docs when they explore the codebase.

## Read these before exploring

- **`GLOSSARY.md`** at the repo root, or
- **`GLOSSARY-MAP.md`** at the repo root, if it exists. It points to one `GLOSSARY.md` per context. Read each one that's relevant to the topic.
- **`docs/adr/`**: read the ADRs that touch the area you're about to work in. In a multi-context repo, also check `src/<context>/docs/adr/` for decisions scoped to that context.

If any of these files is missing, carry on without comment. Don't point out the absence, and don't suggest creating them up front. The `/domain-modeling` skill (reached through `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily, when terms or decisions actually get settled.

## File structure

Single-context repo (most repos):

```
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
```

Multi-context repo (`GLOSSARY-MAP.md` present at the root):

```
/
├── GLOSSARY-MAP.md
├── docs/adr/                          ← system-wide decisions
└── src/
    ├── ordering/
    │   ├── GLOSSARY.md
    │   └── docs/adr/                  ← context-specific decisions
    └── billing/
        ├── GLOSSARY.md
        └── docs/adr/
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, or a test name), use the term as `GLOSSARY.md` defines it. Don't drift into synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that is a signal. Either you're inventing language the project doesn't use (reconsider), or there is a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, say so explicitly rather than overriding it silently:

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_

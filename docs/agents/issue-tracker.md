# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in `.scratch/`.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`.
- Each implementation issue is its own file at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`. Never use one combined tickets file.
- Triage state is recorded in a `Status:` line near the top of each issue file. See `triage-labels.md` for the role strings.
- Comments and conversation history go at the bottom of the file, under a `## Comments` heading.
- Before you start work on a ticket, set `Status: claimed`. When it's done, set `Status: resolved` and append a dated entry under `## Comments`. The entry says what was decided, gives the numbers behind it, and names the commit.

## When a skill says "publish to the issue tracker"

Create a new file under `.scratch/<feature-slug>/`, creating the directory if needed.

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will usually pass the path or the issue number directly.

## Wayfinding operations

Used by `/wayfinder`, and only for an effort that has a `map.md`. Tickets cut from a spec follow the Conventions above. The **map** is one file with one **child** file per ticket.

- **Map**: `.scratch/<effort>/map.md` (the Notes, Decisions-so-far, and Fog body).
- **Child ticket**: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`). A `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `.scratch/<effort>/issues/` for files that are open, unblocked, and unclaimed. The lowest number wins.
- **Claim**: set `Status: claimed` and save before doing any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, then add a context pointer (gist plus link) to the Decisions-so-far section of `map.md`.

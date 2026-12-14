#!/usr/bin/env node
// Entry point the build-team skill calls. The skill is installed as a symlink to
// this folder, and Node resolves imports from the real path, so this runs the
// tested CLI in the repo (tools/team-check/src/team-cli.ts) with its one tool list.
import "../../../tools/team-check/src/team-cli.ts";

# Working in this repository

Read `README.md`. What is not decided yet is in `notes/you.anecdote.channel/study/OPEN.md`.

## Notes, at `notes/`

Design notes, research, plans and experiments go in `notes/`, not in this repo. It is the private
[DiscoveryWritten/notes](https://github.com/DiscoveryWritten/notes) on its `you.anecdote.channel` branch; follow its
`CONVENTIONS.md`. Fill it with `git submodule update --init --checkout notes`, then switch to a branch before
you write. `update = none` keeps CI, and anyone who mounts this repo, from trying to fetch it.

Comments in code and config are one line. Anything longer goes in `notes/you.anecdote.channel/comments/`, one note per source file at
the same path, which is where the long comments that used to be here went.

# The closest folder that names someone decides their level

A person's level inside a folder comes from the closest folder that names them: start at the folder and walk up through the folders it follows. The first one that names them sets their level, higher or lower than anything above. If none does, the organization's default level applies. On a limited folder only named people get in, so the closest name always decides there. Levels follow live: a new folder names nobody and picks up later changes on its parent, never a copy taken when it was made. We chose this over "the most generous level wins", which most document apps use, because it lets an admin turn one person down on one open folder (default Delete, Ali only View on "Contracts") without limiting the folder and naming everyone else. Drive and Box can't do that and had to add separate switches later. The cost: a named entry can lower someone below the default, so the "Who has access" panel must always show a person's entry and where their level comes from.

## Consequences

- The default level is one organization setting (Owner and Admins, on Organization settings), from View to Delete, never Manage access. It starts at Delete on both upgraded and new installs, which matches what every role can do today. Changing it applies at once everywhere it is used, and no stored rows are rewritten.
- The top has no list: documents and folders there always get the default level.
- A moved folder keeps its own named entries and its limited switch. What it got from its old parents is dropped, and the new parent's levels apply. A move that changes only levels, not who can see the folder, gives no extra warning.
- The role still caps every level (ADR 0031).

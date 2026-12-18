# ADR 004 — Maintain persisted book transitions

**Status** Accepted.

Keep the persisted paused flag and refresh queue. Give `Book` ownership of refresh, failure, completion and review updates. Runtime schedule inputs such as the current cloud session and active job remain in the application runtime. Reserve a deleting book ID until its filesystem operation settles.

A single enum or GoF State implementation would obscure combinations such as a paused book with an incomplete refresh and earlier completed pages. The explicit transitions preserve compatibility and make scheduling decisions testable.

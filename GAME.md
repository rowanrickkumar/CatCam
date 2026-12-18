# 60-second game (current flow)

Superseded design note: the flow now continues past `#/results` to a name page
and a global leaderboard. See `README.md` ("The 60-second run") for the
authoritative description. Summary:

- `#/cat` shows the **Start the run** card (hidden while the camera gate is
  up). Start begins a 60 s countdown with a HUD (`m:ss`, `n / 15`).
- Scoring is per run (`runFound` set, cleared on start). Finding the 15th
  gesture ends the run early with the remaining time.
- Finishing shows the cat-themed loading overlay, then:
  - all 15 found -> `#/name` (`mountNamePage` in `leader.js`): time in
    seconds, animated CSS cat, name input, 8-avatar picker; submit calls
    `submitScore` and routes to `#/leaderboard`;
  - time up / Stop -> `#/results` (`mountMissPage`): retry screen only.
- `#/leaderboard` (`mountLeaderboardPage`) fetches the shared board object
  (`restful-api.dev`, `BOARD_ID`) ranked by seconds ascending, highlights the
  entry just saved (`mch.lastEntry`), and falls back to local scores with a
  note if the API is unreachable.
- `game.js` still exports the older `mountResults` (local leaderboard form); it
  is no longer wired into `app.js` but remains unit-tested.

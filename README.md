# Telephone Doodle

An online multiplayer drawing party game in the style of Gartic Phone. Everyone writes a phrase, then the phrases and drawings are passed around: one person draws a phrase, the next describes that drawing, the next draws that description, and so on. At the end you watch every chain unfold and see how far it drifted from the original.

Open it in a browser, share a 4-letter room code, and play from any device. There is nothing to install for players.

## Features

- Rooms with a 4-letter code and a shareable invite link (`/?room=ABCD`)
- 3 to 12 players per room
- Everyone plays at the same time, with a countdown timer per round (30s / 1m / 90s / 2m, or no limit)
- Drawing canvas with 10 colours, brush size, eraser, undo and clear, for mouse and touch
- Synchronised reveal: the host steps through each chain and every player sees it live
- "Play again" returns the same group to the lobby
- Handles players who time out, disconnect or reload the page
- Zero dependencies: just Node.js, no `npm install` needed

## How to play

1. One person enters a name and clicks **Create a room**.
2. Friends enter their name and the room code (or open the invite link) and join.
3. The host picks a time limit and clicks **Start** (needs at least 3 players).
4. Each round everyone works on a different chain:
   - Round 1: write a starting phrase
   - Round 2: draw the phrase you were handed
   - Round 3: describe the drawing you were handed
   - Round 4: draw that description, and so on
5. The game lasts as many rounds as there are players, so every chain passes through everyone.
6. The host reveals each chain one step at a time.

## Run it locally

Requires Node.js 12 or newer.

```bash
node server.js
```

Then open http://localhost:3000. Friends on the same Wi-Fi can use the `http://<your-ip>:3000` address printed in the terminal.

Environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Port to listen on (hosting platforms set this for you) |
| `MIN_PLAYERS` | `3` | Minimum players needed to start (useful for testing) |

## Deploy

Any host that runs a Node web service works. On Render's free plan:

1. Push this folder to a GitHub repository.
2. Create a **Web Service** from the repo.
3. Set **Start Command** to `node server.js` and pick the **Free** instance type.

Free plans sleep after a period of inactivity, so the first visit after a quiet spell can take about a minute.

## Project structure

```
index.html    The whole client: UI, drawing canvas, game screens (HTML + CSS + JS)
server.js     The server: HTTP, live updates, rooms and all game rules
package.json  Start script and Node version
```

## Design

### Architecture

A single Node process serves the page and runs the game. The server is the source of truth; browsers are thin clients that render whatever state they are sent.

```
 Browser (index.html)                         Node server (server.js)
 ────────────────────                         ───────────────────────
 POST /api/<action>  ─────────────────────▶   validates and applies the action
                                              updates the room in memory
 GET /events (SSE)   ◀─────────────────────   pushes a fresh per-player view
 GET /img/...        ◀─────────────────────   serves drawings as image files
```

- **Actions go up over HTTP `POST`.** The actions are `create`, `join`, `settings`, `start`, `submit`, `skip`, `next`, `again` and `leave`.
- **State comes down over Server-Sent Events (SSE).** Each player holds one open `/events` connection. Whenever a room changes, the server sends each player their own view of it. SSE reconnects by itself if the connection drops, and needs no libraries, which is why it was chosen over WebSockets.
- **Drawings are served as images.** A drawing is stored as a JPEG in server memory and sent to clients as a URL (`/img/<room>/<game>/<chain>/<round>`) rather than inside every state update. This keeps updates tiny and lets browsers cache each image.

### Game model

- A room has a phase: `lobby`, `play` or `reveal`.
- When the game starts, the players are shuffled into a fixed order. With N players there are N chains and N rounds.
- In round `r`, the player at position `i` works on chain `(i - r) mod N`. Over N rounds every chain is touched by every player exactly once.
- Even rounds (0, 2, 4, ...) are text (write or describe). Odd rounds are drawings.
- Each entry is stored under the key `chain:round`.
- A round ends when all players have submitted, or when the timer runs out. After the deadline the server waits 5 more seconds for last-second auto-submits, then fills any blanks and moves on.
- Write and describe rounds get half the drawing time, with a minimum of 20 seconds.

### What each player is allowed to see

The server builds a separate view for each player. During play you only receive the single previous entry you need to draw or describe, never the whole chain, so you cannot peek ahead. The full chain is sent only during the reveal.

### Client rendering

The page does not re-render on every update, because that would wipe a half-finished drawing or a half-typed sentence. A view is rebuilt only when its key changes (phase, game, round, chain, or whether you have submitted). Between key changes, small patch functions update just the parts that move, such as the player chips, the countdown and newly revealed entries.

The countdown runs locally from the time remaining that the server last reported, so it does not depend on the clocks of the players' devices. When it hits zero the client auto-submits whatever you have.

### Reliability

- A player's id and room code are kept in `sessionStorage`, so reloading the tab puts you back in the game.
- Disconnects are tolerated: a player who drops in the lobby is removed after 15 seconds, and one who drops mid-game is kept for 8 seconds before the host role is passed on if they were the host.
- The host can **Skip stragglers** during a round to fill in missing answers and move on.
- Empty or idle rooms are deleted after 3 hours.
- Input is cleaned on the server: names are limited to 14 characters, phrases to 80, and uploaded drawings must be JPEG or PNG under a size limit.

### Trade-offs and limitations

- **State lives in memory.** There is no database. A server restart or a free-tier sleep ends any game in progress. This keeps the project simple and dependency-free, but games are not durable.
- **One server process.** Rooms are not shared across multiple instances, so it is designed for a single instance.
- **No accounts or chat.** Players are identified by a random id and a name they type. Use voice chat or a call alongside it.
- **No moderation.** Anyone with a room code can join while the room is in the lobby.

## Ideas for next steps

- Save finished games to a file or database so chains can be revisited
- Download or share a chain as an image
- Custom starting prompts or themed word packs
- Kick player button for the host
- Persistent storage so games survive restarts

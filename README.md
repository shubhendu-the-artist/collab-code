# DevSync

DevSync is a Next.js collaborative project editor. It uses MongoDB for
accounts, project ownership, project metadata, and source files; Monaco for editing;
Yjs/Hocuspocus for per-file collaboration; and WebContainers for browser-local
Node.js execution and previews.

## Local setup

Requirements: a supported Node.js release, MongoDB, and a browser that supports
WebContainers. WebContainers require a secure context and Cross-Origin
Isolation. `next.config.ts` configures the required COOP/COEP headers for the
Next.js app.

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env.local` and set `MONGODB_URI`, `AUTH_SECRET`,
   `AUTH_URL`, and `NEXT_PUBLIC_APP_URL`. Generate an auth secret with:

   ```sh
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```

3. Start the app:

   ```sh
   npm run dev
   ```

4. To enable collaborative editing, start Hocuspocus in a second terminal:

   ```sh
   npm run collab
   ```

   Configure `HOCUSPOCUS_PORT`, `NEXT_PUBLIC_HOCUSPOCUS_URL`, and
   `COLLAB_INTERNAL_SECRET` consistently for the app and collaboration service.
   The app remains usable without Hocuspocus, but real-time editing will not
   connect.

5. Optional realtime & background scalability services (Socket.IO chat/file
   events, BullMQ background worker, and Redis caching/pub-sub):

   ```sh
   npm run socket
   npm run worker
   ```

   Set `REDIS_URL` in `.env.local` to enable the `@socket.io/redis-adapter`,
   Hocuspocus cross-instance Yjs pub/sub, Redis project-access/AI-summary
   caching, and BullMQ background workers. Without `REDIS_URL`, Next.js and
   Socket.IO fall back gracefully to single-node mode.

Open `http://localhost:3000`. To activate Nemotron, configure `NVIDIA_API_KEY`.
`NVIDIA_BASE_URL` and `NVIDIA_MODEL` are supported; the existing
`NVIDIA_API_BASE_URL` and `NVIDIA_MODEL_ID` names remain compatible and take
precedence when both forms are set. The default model is
`nvidia/nemotron-3-ultra-550b-a55b`. NVIDIA credentials are read only by the
server-side AI service.

For an existing DevSync database, back it up and run `npm run migrate:projects`
with `MONGODB_URI` configured before deploying this version. The migration is
idempotent: it assigns each existing project to its former workspace owner,
copies workspace/group memberships to the applicable projects, converts
pending invitations, removes active workspace/group records, and archives
workspace metadata, legacy memberships, and workspace-only activity in
`workspaceMigrationArchive`.
Existing accounts receive a unique username if they do not have one.

## Projects

Projects are directly owned by user accounts. Each project has independent
members, files, chat, AI context, and browser runtime. Owners and Admins can
invite collaborators by email or username with the Admin, Editor, or Viewer
role; only the project owner can assign Admin. Project APIs, AI tools, and
realtime services enforce project membership.

The project dialog can create empty projects or executable starters:

- Static HTML, CSS, and JavaScript
- React + Vite (JavaScript or TypeScript)
- Vue + Vite (JavaScript or TypeScript)
- Next.js and Next.js full-stack
- React + Express and Express API

An optional natural-language prompt asks the configured AI service to generate
the initial files. The file explorer supports nested folders and text files;
source changes are saved to MongoDB. Runtime-generated source and manifest
changes are synchronized back to project storage, while `node_modules`, build
output, and runtime caches are excluded.

Static projects retain the in-browser HTML preview. Projects with a
`package.json` mount into WebContainer, where npm installation, the configured
development command, an xterm.js shell, and the preview iframe run in the
user's browser. Each collaborator runs a separate WebContainer. WebContainers
do not support every Node package or native binary; unsupported dependencies
are reported by the runtime. They do not provide a local MongoDB or other
database server; use a configured remote database when a project requires one.

## Current service boundaries

- Hocuspocus persists Yjs document state and source file text in MongoDB and
  supports horizontal pub/sub scaling via Redis (`REDIS_URL`). It excludes
  `node_modules` and build directories.
- Socket.IO (`server/socket.ts`) handles real-time project chat (`MessageModel`)
  and source-file change notifications (`files:changed`), scaling horizontally
  via `@socket.io/redis-adapter` when `REDIS_URL` is set.
- BullMQ (`server/worker.ts`) processes background activity logging, AI context
  summary refreshes, and project cleanup jobs when `REDIS_URL` is configured.
- The AI agent uses cached project summaries, selective file context, and
  streaming SSE responses alongside project-scoped list/read/write file tools.
  See `docs/ARCHITECTURE_OPTIMIZATIONS.md` for full architectural details.

## Validation

```sh
npm run typecheck
npm run lint
npm run benchmark
npm run build
```

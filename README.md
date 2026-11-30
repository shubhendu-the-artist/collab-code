# DevSync

DevSync is a Next.js collaborative project workspace. It uses MongoDB for
accounts, workspaces, project metadata, and source files; Monaco for editing;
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

Open `http://localhost:3000`. To activate Nemotron, configure `NVIDIA_API_KEY`.
`NVIDIA_BASE_URL` and `NVIDIA_MODEL` are supported; the existing
`NVIDIA_API_BASE_URL` and `NVIDIA_MODEL_ID` names remain compatible and take
precedence when both forms are set. The default model is
`nvidia/nemotron-3-ultra-550b-a55b`. NVIDIA credentials are read only by the
server-side AI service.

## Project workspace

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

- Hocuspocus persists Yjs document state and file text in MongoDB. It is a
  separate process, not a WebContainer runtime.
- The AI agent currently has project-scoped list/read/write file tools and
  enforces workspace permissions and credential-file exclusions. File writes
  are currently applied directly; an AI diff approval workflow and execution
  tools such as `run_tests` are not yet implemented.
- The workspace chat panel is not connected to a Socket.IO server or message
  API yet. Socket.IO dependencies and message persistence models alone do not
  provide live chat.

## Validation

```sh
npm run typecheck
npm run lint
npm run build
```

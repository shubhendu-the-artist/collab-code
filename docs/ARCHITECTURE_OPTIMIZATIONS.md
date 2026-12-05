# DevSync Architecture & Performance Optimizations

This document summarizes the architectural and performance improvements implemented across DevSync's WebContainer runtime, project startup templates, editor/UI layer, Yjs/Hocuspocus collaboration, Redis/Socket.IO/BullMQ scalability services, MongoDB persistence, and Nemotron AI agent.

## 1. WebContainer Lifecycle (`src/lib/webcontainer.ts`, `src/hooks/use-webcontainer.ts`)

- **Single reusable instance per browser tab**: `bootWebContainer` boots one singleton `WebContainer` (`workdirName: "devsync"`) and reuses it across project switches without calling `teardown()`.
- **Initial mount once + incremental filesystem writes**: `syncProjectFilesIncremental` mounts the initial tree once per project and maintains per-path content fingerprints (`fastContentFingerprint`). Subsequent runs or file edits write only changed files and remove only deleted files.
- **Filtered runtime watcher**: `useWebContainer` ignores `node_modules`, `.next`, `.vite`, `dist`, `build`, and internal `.devsync-deps-hash` events directly inside `fs.watch` and uploads only files whose fingerprint changed.
- **Process tracking & cleanup**: All spawned processes (`runContainerCommand`, `installDependencies`, `startDevServer`) are registered in `activeProcesses` and cleaned up on project switch or unmount via `killTrackedProcess` / `cleanupAllContainerProcesses`.

## 2. Fast Project Startup & Dependency Caching (`src/lib/project-starter-files.ts`, `src/lib/template-lockfiles.json`, `src/lib/deps-hash.ts`)

- **Pre-resolved lockfiles**: `buildStarterFilesWithLockfile` attaches pre-resolved lockfileVersion 3 `/package-lock.json` manifests (kept server-side in `src/lib/template-lockfiles.json` so client bundles stay small) for React+Vite, Vue+Vite, Express, React+Express, and Next.js templates.
- **Metadata split**: `src/lib/project-template-metadata.ts` separates lightweight template metadata from template source payloads (`src/lib/project-templates.ts`) so client components do not bundle template strings.
- **Conditional dependency installation**: `computeDependenciesHash` hashes normalized `dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies`, and `package-lock.json`. Before running `npm install --no-audit --no-fund --prefer-offline --loglevel=error`, `checkDependenciesNeedInstall` verifies `/node_modules` and `/node_modules/.devsync-deps-hash`; matching projects skip `npm install` (`0 ms`).

## 3. Editor Performance & List Virtualization (`src/components/workspace/`)

- **Lazy loading**: `MonacoEditor`, `WebContainerTerminal`, `ConsoleOutput`, and `Preview` are loaded dynamically (`next/dynamic(..., { ssr: false })`) so heavy `@xterm/xterm` and Monaco chunks are deferred until needed.
- **Debounced editor state**: `ProjectWorkbench` buffers keystrokes in `liveContentByTabRef`, debounces React tab state sync (`200 ms`), DB auto-save (`750 ms`), and uses `path` + `defaultValue` on `<MonacoEditor>` so per-file undo history is preserved and typing does not re-render the file explorer or bottom panels.
- **List virtualization**:
  - `src/components/workspace/virtual-file-tree.tsx` flattens expanded nodes (`flattenVisibleFileTree`) and virtualizes rows with `@tanstack/react-virtual`.
  - `src/components/workspace/console-output.tsx` virtualizes runtime and browser console logs with `@tanstack/react-virtual`.

## 4. Real-Time Collaboration (`server/hocuspocus.ts`, `src/hooks/use-collab.ts`, `src/lib/collab-client-token.ts`)

- **Shared WebSocket multiplexing & token caching**: `getCachedCollabToken` caches project tokens per `(workspaceId, projectId)`. `useCollab` maintains one `HocuspocusProviderWebsocket` per project and attaches per-file `HocuspocusProvider` instances (`flushDelay: 40`) so switching tabs does not re-open WebSockets or re-fetch tokens.
- **Source-only synchronization**: `onLoadDocument` and `useCollab` reject `node_modules` and ignored runtime paths (`isIgnoredRuntimePath`).
- **Write deduplication & Redis horizontal scaling**: `server/hocuspocus.ts` tracks last-persisted `contentHash` per document to skip no-op MongoDB writes and publishes/applies Yjs updates over Redis pub/sub (`devsync:yjs:*`) when `REDIS_URL` is configured.

## 5. Scalability: Redis, Socket.IO Adapter, BullMQ Workers & Pino (`src/lib/redis.ts`, `src/lib/queue.ts`, `server/socket.ts`, `server/worker.ts`)

- **Redis (`ioredis`)**: Optional singleton + pub/sub factory (`REDIS_URL`). Supports stateless project access caching (`src/lib/server-context.ts`), AI context summary caching, and cross-instance event broadcasting (`devsync:events`). Gracefully degrades when `REDIS_URL` is unset.
- **Socket.IO (`server/socket.ts`)**: Authenticates with `verifyCollabToken`, uses `@socket.io/redis-adapter` when Redis is available, powers live Team Chat (`chat:message` backed by `MessageModel`), and broadcasts source-only `files:changed` / `deps:updated` notifications.
- **BullMQ (`server/worker.ts`, `src/lib/queue.ts`)**: Offloads `activity.record`, `ai.refresh-summary`, and `project.cleanup` jobs from request handlers (with inline fallback when Redis is not configured).
- **Logging (`src/lib/logger.ts`)**: Structured `pino` logging with secret redaction across API routes and background servers.

## 6. MongoDB Schemas, Indexes, Pagination & Batch Persistence

- **Connection pooling (`src/lib/db.ts`)**: Configured `maxPoolSize: 20`, `minPoolSize: 2`, `maxIdleTimeMS: 30000`, and `socketTimeoutMS: 45000`.
- **Indexes & schemas**: Removed duplicate single-field indexes on `Workspace`, `Project`, `ProjectFile`, `YjsDocument`, `Message`, and `Activity`; added compound indexes matching query/sort patterns (`{ projectId: 1, isDeleted: 1, type: -1, name: 1 }`, `{ projectId: 1, deletedAt: 1, createdAt: -1 }`, `{ workspaceId: 1, updatedAt: -1 }`); added `depsHash` and cached `aiSummary` fields to `ProjectModel`.
- **Pagination (`src/lib/pagination.ts`)**: Added cursor/offset pagination to `/projects`, `/files`, `/members`, `/invitations`, and the new `/messages` endpoint.
- **Batch persistence (`src/lib/project-fs.ts`, `src/lib/project-starter-files.ts`, `files/sync/route.ts`)**: Replaced per-file sequential DB loops with `batchEnsureFolders`, single-query `contentHash` deduplication, and `ProjectFileModel.bulkWrite`.

## 7. Nemotron AI Optimization (`src/lib/ai-context.ts`, `src/lib/ai-agent.ts`)

- **Cached project summaries**: `buildAndCacheProjectSummary` computes a deterministic file-tree fingerprint (`treeHash`) and caches compact project manifests in memory, Redis (`AI_CONTEXT_CACHE_TTL_SECONDS`), and `ProjectModel`.
- **Selective project context**: `selectRelevantProjectFiles` ranks source files by active editor tab (`activeFilePath`), entry/manifest priority, and prompt token relevance within `AI_CONTEXT_CHAR_BUDGET`, reducing initial tool round-trips.
- **Direct token streaming & parallel tool execution**: `createProjectAgentResponse` streams tokens directly from each upstream SSE round without a redundant post-tool summary call, and executes multiple tool calls in a round concurrently via `Promise.all`.

## 8. Measured Benchmarks (`npm run benchmark` / Client Telemetry)

Measured via `npx tsx scripts/benchmark.ts` (Node.js v24.21.0) and client-side `RuntimePerfMetrics` (`src/lib/perf.ts`, visible in Workspace Settings):

- **Template + Lockfile Generation**: 8 templates (7 with lockfileVersion 3 `package-lock.json`) generated in **15.48 ms**.
- **Incremental FS Sync Payload (201 files, 1 edited)**: Full tree `123,840 bytes` (`1.54 ms`) vs incremental diff `569 bytes` (`1.16 ms`) — **99.5% payload reduction**.
- **Virtualized File Tree Flattening (2,001 nodes)**: Flattened in **0.94 ms**; `@tanstack/react-virtual` renders only visible viewport rows (~20 DOM nodes).
- **Yjs Update Coalescing (100 sequential edits)**: `100` unmerged updates (`2,457 bytes`) compacted into `1` merged update (`1,583 bytes`, **35.6% byte reduction**) and applied in **80.00 ms**.
- **Memory Footprint**: Node benchmark heap `83.84 MB` -> `66.01 MB`; browser JS heap tracked live via `performance.memory` in `RuntimePerfMetrics`.

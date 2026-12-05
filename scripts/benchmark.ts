import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import * as Y from "yjs";
import { computeDependenciesHash, fastContentFingerprint } from "../src/lib/deps-hash";
import { buildStarterFilesWithLockfile } from "../src/lib/project-starter-files";
import { PROJECT_TEMPLATES } from "../src/lib/project-template-metadata";
import { buildFileSystemTree } from "../src/lib/webcontainer-tree";
import { flattenVisibleFileTree } from "../src/components/workspace/virtual-file-tree";
import type { FileNode } from "../src/types/domain";

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function runBenchmarks() {
  const heapBefore = process.memoryUsage().heapUsed;
  console.log("=== DevSync Performance & Architecture Benchmark ===");
  console.log(`Initial Node heap: ${formatMb(heapBefore)}\n`);

  // 1. Template & Lockfile Startup Benchmark
  const templateStart = performance.now();
  let lockfileCount = 0;
  for (const tpl of PROJECT_TEMPLATES) {
    const files = buildStarterFilesWithLockfile(
      tpl.id,
      `bench-${tpl.id}`,
      tpl.defaultVariant
    );
    assert.ok(files.length > 0, `${tpl.id} must produce starter files`);
    if (tpl.id !== "static-html") {
      const pkg = files.find((f) => f.path === "/package.json");
      const lock = files.find((f) => f.path === "/package-lock.json");
      assert.ok(pkg, `${tpl.id} missing /package.json`);
      assert.ok(lock, `${tpl.id} missing /package-lock.json`);
      lockfileCount += 1;

      const parsedLock = JSON.parse(lock.content) as {
        lockfileVersion?: number;
        packages?: Record<string, unknown>;
      };
      assert.equal(parsedLock.lockfileVersion, 3, `${tpl.id} lockfileVersion must be 3`);
      assert.ok(
        Object.keys(parsedLock.packages ?? {}).length > 1,
        `${tpl.id} lockfile must contain resolved dependency tree`
      );
    }
  }
  const templateMs = performance.now() - templateStart;
  console.log(
    `[1] Templates & Lockfiles: ${PROJECT_TEMPLATES.length} templates (${lockfileCount} with lockfiles) generated in ${templateMs.toFixed(2)} ms`
  );

  // 2. Dependency Change Detection & Incremental FS Diff Benchmark
  const syntheticFiles = Array.from({ length: 200 }, (_, i) => ({
    path: `/src/module-${i}.ts`,
    type: "file" as const,
    content: `export const value${i} = ${i};\n`.repeat(20),
  }));
  syntheticFiles.push({
    path: "/package.json",
    type: "file" as const,
    content: JSON.stringify({
      name: "bench",
      dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
    }),
  });

  const fullTreeStart = performance.now();
  const fullTree = buildFileSystemTree(syntheticFiles);
  const fullTreeMs = performance.now() - fullTreeStart;
  const fullPayloadBytes = Buffer.byteLength(JSON.stringify(fullTree), "utf8");

  const fpMap = new Map<string, string>();
  for (const f of syntheticFiles) {
    fpMap.set(f.path, fastContentFingerprint(f.content));
  }

  // Mutate 1 file out of 201
  const updatedFiles = syntheticFiles.map((f, idx) =>
    idx === 42 ? { ...f, content: `${f.content}\nexport const edited = true;\n` } : f
  );

  const incStart = performance.now();
  let changedCount = 0;
  let changedBytes = 0;
  for (const f of updatedFiles) {
    const nextFp = fastContentFingerprint(f.content);
    if (fpMap.get(f.path) !== nextFp) {
      changedCount += 1;
      changedBytes += Buffer.byteLength(f.content, "utf8");
    }
  }
  const incMs = performance.now() - incStart;
  assert.equal(changedCount, 1);

  const hashA = computeDependenciesHash(
    JSON.stringify({ dependencies: { react: "^18.3.1" } })
  );
  const hashB = computeDependenciesHash(
    JSON.stringify({ dependencies: { react: "^18.3.1" }, scripts: { dev: "vite" } })
  );
  const hashC = computeDependenciesHash(
    JSON.stringify({ dependencies: { react: "^19.0.0" } })
  );
  assert.equal(hashA, hashB, "Non-dependency package.json changes must NOT trigger reinstall");
  assert.notEqual(hashA, hashC, "Dependency version change MUST trigger reinstall");

  console.log(
    `[2] Incremental FS Diff (201 files, 1 edited): full tree=${fullPayloadBytes} bytes (${fullTreeMs.toFixed(2)} ms) vs incremental=${changedBytes} bytes (${incMs.toFixed(2)} ms, ${(
      (1 - changedBytes / fullPayloadBytes) *
      100
    ).toFixed(1)}% payload reduction)`
  );

  // 3. File Tree Virtualization Flattening Benchmark (2,000 nodes)
  const now = new Date().toISOString();
  const largeChildren: FileNode[] = Array.from({ length: 40 }, (_, folderIdx) => ({
    id: `folder-${folderIdx}`,
    projectId: "proj",
    parentId: "root",
    name: `feature-${folderIdx}`,
    path: `/src/feature-${folderIdx}`,
    type: "folder",
    children: Array.from({ length: 49 }, (_, fileIdx) => ({
      id: `file-${folderIdx}-${fileIdx}`,
      projectId: "proj",
      parentId: `folder-${folderIdx}`,
      name: `component-${fileIdx}.tsx`,
      path: `/src/feature-${folderIdx}/component-${fileIdx}.tsx`,
      type: "file",
      children: [],
      createdAt: now,
      updatedAt: now,
    })),
    createdAt: now,
    updatedAt: now,
  }));
  const rootNode: FileNode = {
    id: "root",
    projectId: "proj",
    parentId: null,
    name: "root",
    path: "/",
    type: "folder",
    children: largeChildren,
    createdAt: now,
    updatedAt: now,
  };
  const allExpanded = new Set<string>(["root", ...largeChildren.map((c) => c.id)]);
  const treeStart = performance.now();
  const flattened = flattenVisibleFileTree(rootNode, allExpanded);
  const treeMs = performance.now() - treeStart;
  assert.equal(flattened.length, 1 + 40 + 40 * 49);
  console.log(
    `[3] Virtual File Tree Flatten: ${flattened.length} visible nodes flattened in ${treeMs.toFixed(2)} ms (virtualizer renders ~20 DOM rows)`
  );

  // 4. Yjs Collaboration Update Coalescing & Sync Latency Benchmark
  const docA = new Y.Doc();
  const docB = new Y.Doc();
  const textA = docA.getText("monaco");
  const updates: Uint8Array[] = [];
  docA.on("update", (u: Uint8Array) => updates.push(u));

  const yjsStart = performance.now();
  for (let i = 0; i < 100; i += 1) {
    textA.insert(textA.length, `line ${i}\n`);
  }
  const unmergedBytes = updates.reduce((sum, u) => sum + u.byteLength, 0);
  const mergedUpdate = Y.mergeUpdates(updates);
  Y.applyUpdate(docB, mergedUpdate);
  const yjsMs = performance.now() - yjsStart;
  assert.equal(docB.getText("monaco").toString(), textA.toString());
  console.log(
    `[4] Yjs Collaboration Coalescing (100 edits): ${updates.length} updates (${unmergedBytes} bytes) -> 1 merged update (${mergedUpdate.byteLength} bytes, ${(
      (1 - mergedUpdate.byteLength / unmergedBytes) *
      100
    ).toFixed(1)}% reduction) synced in ${yjsMs.toFixed(2)} ms`
  );

  const heapAfter = process.memoryUsage().heapUsed;
  console.log(`\nFinal Node heap: ${formatMb(heapAfter)} (delta: ${formatMb(heapAfter - heapBefore)})`);
}

void runBenchmarks();

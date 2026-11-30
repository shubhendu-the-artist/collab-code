import { detectLanguageFromFilename } from "@/lib/constants";
import type {
  ProjectFramework,
  ProjectLanguageVariant,
  ProjectRuntimeConfig,
  ProjectTemplateId,
} from "@/types/domain";

export interface TemplateFileSpec {
  path: string;
  content: string;
  language?: string;
}

export interface ProjectTemplateMetadata {
  id: ProjectTemplateId;
  category: "static" | "frontend" | "fullstack";
  name: string;
  description: string;
  framework: ProjectFramework;
  defaultVariant: ProjectLanguageVariant;
  supportsVariantToggle: boolean;
  runtimeConfig: ProjectRuntimeConfig;
}

export const PROJECT_TEMPLATES: ProjectTemplateMetadata[] = [
  {
    id: "static-html",
    category: "static",
    name: "HTML + CSS + JavaScript",
    description: "Zero-build static web app with live instant HTML preview and console bridge.",
    framework: "static",
    defaultVariant: "js",
    supportsVariantToggle: false,
    runtimeConfig: {
      defaultPort: 0,
      previewPath: "/",
    },
  },
  {
    id: "react-vite",
    category: "frontend",
    name: "React + Vite",
    description: "Modern React SPA powered by Vite with fast HMR inside WebContainer.",
    framework: "react",
    defaultVariant: "js",
    supportsVariantToggle: true,
    runtimeConfig: {
      installCommand: "npm install",
      devCommand: "npm run dev",
      testCommand: "npm test",
      defaultPort: 5173,
      previewPath: "/",
    },
  },
  {
    id: "react-ts-vite",
    category: "frontend",
    name: "React + TypeScript + Vite",
    description: "Typed React 18 SPA with Vite, TypeScript config, and strict component structure.",
    framework: "react",
    defaultVariant: "ts",
    supportsVariantToggle: false,
    runtimeConfig: {
      installCommand: "npm install",
      devCommand: "npm run dev",
      testCommand: "npm test",
      defaultPort: 5173,
      previewPath: "/",
    },
  },
  {
    id: "vue-vite",
    category: "frontend",
    name: "Vue + Vite",
    description: "Vue 3 Single File Component starter running directly inside WebContainer.",
    framework: "vue",
    defaultVariant: "js",
    supportsVariantToggle: true,
    runtimeConfig: {
      installCommand: "npm install",
      devCommand: "npm run dev",
      testCommand: "npm test",
      defaultPort: 5173,
      previewPath: "/",
    },
  },
  {
    id: "nextjs",
    category: "frontend",
    name: "Next.js",
    description: "Next.js App Router frontend starter tuned for in-browser WebContainer execution.",
    framework: "nextjs",
    defaultVariant: "ts",
    supportsVariantToggle: true,
    runtimeConfig: {
      installCommand: "npm install",
      devCommand: "npm run dev",
      testCommand: "npm test",
      defaultPort: 3000,
      previewPath: "/",
    },
  },
  {
    id: "nextjs-fullstack",
    category: "fullstack",
    name: "Next.js Full-Stack",
    description: "Next.js App Router UI + REST API routes + configurable remote database layer.",
    framework: "nextjs",
    defaultVariant: "ts",
    supportsVariantToggle: true,
    runtimeConfig: {
      installCommand: "npm install",
      devCommand: "npm run dev",
      testCommand: "npm test",
      defaultPort: 3000,
      previewPath: "/",
    },
  },
  {
    id: "react-express",
    category: "fullstack",
    name: "React + Node.js + Express",
    description: "Vite React frontend proxied to a live Node.js Express API backend in WebContainer.",
    framework: "express",
    defaultVariant: "js",
    supportsVariantToggle: true,
    runtimeConfig: {
      installCommand: "npm install",
      devCommand: "npm run dev",
      testCommand: "npm test",
      defaultPort: 5173,
      previewPath: "/",
    },
  },
  {
    id: "node-express-api",
    category: "fullstack",
    name: "Node.js + Express API",
    description: "Express REST service with health endpoint, CRUD routes, tests, and interactive API landing page.",
    framework: "express",
    defaultVariant: "js",
    supportsVariantToggle: true,
    runtimeConfig: {
      installCommand: "npm install",
      devCommand: "npm run dev",
      testCommand: "npm test",
      defaultPort: 4000,
      previewPath: "/",
    },
  },
];

export function getTemplateMetadata(templateId: ProjectTemplateId): ProjectTemplateMetadata {
  return (
    PROJECT_TEMPLATES.find((template) => template.id === templateId) ??
    PROJECT_TEMPLATES[0]
  );
}

function toPackageName(projectName: string): string {
  const cleaned = projectName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "devsync-app";
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function withLanguages(files: TemplateFileSpec[]): TemplateFileSpec[] {
  return files.map((file) => ({
    path: file.path.startsWith("/") ? file.path : `/${file.path}`,
    content: file.content,
    language: file.language ?? detectLanguageFromFilename(file.path),
  }));
}

export function buildTemplateFiles(
  templateId: ProjectTemplateId,
  projectName: string,
  variant?: ProjectLanguageVariant
): TemplateFileSpec[] {
  const meta = getTemplateMetadata(templateId);
  const lang = meta.supportsVariantToggle
    ? variant ?? meta.defaultVariant
    : meta.defaultVariant;
  const isTs = lang === "ts";
  const pkgName = toPackageName(projectName);
  const safeName = escapeHtml(projectName);

  switch (templateId) {
    case "static-html":
      return withLanguages([
        {
          path: "/index.html",
          content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeName}</title>
  <link rel="stylesheet" href="style.css" />
</head>
<body>
  <main class="container">
    <span class="badge">DevSync Static App</span>
    <h1>${safeName}</h1>
    <p>Edit <code>index.html</code>, <code>style.css</code>, or <code>script.js</code> to see live updates.</p>
    <button id="counter-btn" type="button">Clicks: 0</button>
  </main>
  <script src="script.js"></script>
</body>
</html>
`,
        },
        {
          path: "/style.css",
          content: `body {
  font-family: system-ui, -apple-system, sans-serif;
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  background: #0f172a;
  color: #e2e8f0;
}

.container {
  max-width: 480px;
  padding: 2rem;
  border-radius: 12px;
  background: #1e293b;
  border: 1px solid #334155;
  text-align: center;
}

.badge {
  display: inline-block;
  padding: 0.25rem 0.65rem;
  border-radius: 9999px;
  font-size: 0.75rem;
  background: rgba(56, 189, 248, 0.15);
  color: #38bdf8;
}

button {
  margin-top: 1rem;
  padding: 0.6rem 1.2rem;
  border-radius: 8px;
  border: none;
  background: #38bdf8;
  color: #082f49;
  font-weight: 600;
  cursor: pointer;
}
`,
        },
        {
          path: "/script.js",
          content: `const btn = document.getElementById("counter-btn");
let count = 0;

if (btn) {
  btn.addEventListener("click", () => {
    count += 1;
    btn.textContent = \`Clicks: \${count}\`;
    console.log("Button clicked", { count });
  });
}

console.log("${projectName.replace(/"/g, '\\"')} ready");
`,
        },
      ]);

    case "react-vite":
    case "react-ts-vite": {
      const ext = templateId === "react-ts-vite" || isTs ? "tsx" : "jsx";
      const useTs = ext === "tsx";
      const files: TemplateFileSpec[] = [
        {
          path: "/package.json",
          content: JSON.stringify(
            {
              name: pkgName,
              private: true,
              version: "0.1.0",
              type: "module",
              scripts: {
                dev: "vite --host 0.0.0.0 --port 5173",
                build: useTs ? "tsc --noEmit && vite build" : "vite build",
                preview: "vite preview --host 0.0.0.0 --port 4173",
                test: "node --test",
              },
              dependencies: {
                react: "^18.3.1",
                "react-dom": "^18.3.1",
              },
              devDependencies: {
                "@vitejs/plugin-react": "^4.3.4",
                vite: "^5.4.11",
                ...(useTs
                  ? {
                      "@types/react": "^18.3.12",
                      "@types/react-dom": "^18.3.1",
                      typescript: "^5.6.3",
                    }
                  : {}),
              },
            },
            null,
            2
          ),
        },
        {
          path: "/index.html",
          content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeName}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.${ext}"></script>
  </body>
</html>
`,
        },
        {
          path: useTs ? "/vite.config.ts" : "/vite.config.js",
          content: `import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
  },
});
`,
        },
        {
          path: `/src/main.${ext}`,
          content: `import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")${useTs ? "!" : ""}).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
`,
        },
        {
          path: `/src/App.${ext}`,
          content: `import { useState } from "react";

export default function App() {
  const [count, setCount] = useState(0);

  return (
    <main className="app-shell">
      <div className="card">
        <span className="pill">React + Vite${useTs ? " + TypeScript" : ""}</span>
        <h1>${safeName}</h1>
        <p>Running inside an in-browser WebContainer runtime.</p>
        <button type="button" onClick={() => setCount((c) => c + 1)}>
          Count is {count}
        </button>
      </div>
    </main>
  );
}
`,
        },
        {
          path: "/src/index.css",
          content: `:root {
  color-scheme: dark;
  font-family: system-ui, -apple-system, sans-serif;
}

body {
  margin: 0;
  min-height: 100vh;
  background: #0b1120;
  color: #f8fafc;
}

.app-shell {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 1.5rem;
}

.card {
  max-width: 460px;
  width: 100%;
  border-radius: 14px;
  border: 1px solid #1e293b;
  background: #111827;
  padding: 2rem;
  text-align: center;
}

.pill {
  display: inline-block;
  padding: 0.25rem 0.75rem;
  border-radius: 999px;
  font-size: 0.75rem;
  color: #38bdf8;
  background: rgba(56, 189, 248, 0.12);
}

button {
  margin-top: 1rem;
  padding: 0.65rem 1.25rem;
  border-radius: 8px;
  border: none;
  background: #38bdf8;
  color: #082f49;
  font-weight: 600;
  cursor: pointer;
}
`,
        },
        {
          path: "/test/app.test.mjs",
          content: `import test from "node:test";
import assert from "node:assert/strict";

test("starter arithmetic sanity check", () => {
  assert.equal(1 + 1, 2);
});
`,
        },
      ];

      if (useTs) {
        files.push({
          path: "/tsconfig.json",
          content: JSON.stringify(
            {
              compilerOptions: {
                target: "ES2020",
                useDefineForClassFields: true,
                lib: ["ES2020", "DOM", "DOM.Iterable"],
                module: "ESNext",
                skipLibCheck: true,
                moduleResolution: "bundler",
                allowImportingTsExtensions: true,
                resolveJsonModule: true,
                isolatedModules: true,
                noEmit: true,
                jsx: "react-jsx",
                strict: true,
              },
              include: ["src"],
            },
            null,
            2
          ),
        });
      }

      return withLanguages(files);
    }

    case "vue-vite": {
      const scriptExt = isTs ? "ts" : "js";
      const files: TemplateFileSpec[] = [
        {
          path: "/package.json",
          content: JSON.stringify(
            {
              name: pkgName,
              private: true,
              version: "0.1.0",
              type: "module",
              scripts: {
                dev: "vite --host 0.0.0.0 --port 5173",
                build: "vite build",
                preview: "vite preview --host 0.0.0.0 --port 4173",
                test: "node --test",
              },
              dependencies: {
                vue: "^3.5.13",
              },
              devDependencies: {
                "@vitejs/plugin-vue": "^5.2.1",
                vite: "^5.4.11",
                ...(isTs ? { typescript: "^5.6.3" } : {}),
              },
            },
            null,
            2
          ),
        },
        {
          path: "/index.html",
          content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeName}</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/src/main.${scriptExt}"></script>
  </body>
</html>
`,
        },
        {
          path: isTs ? "/vite.config.ts" : "/vite.config.js",
          content: `import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

export default defineConfig({
  plugins: [vue()],
  server: {
    host: "0.0.0.0",
    port: 5173,
  },
});
`,
        },
        {
          path: `/src/main.${scriptExt}`,
          content: `import { createApp } from "vue";
import App from "./App.vue";
import "./style.css";

createApp(App).mount("#app");
`,
        },
        {
          path: "/src/App.vue",
          content: `<script setup${isTs ? ' lang="ts"' : ""}>
import { ref } from "vue";

const count = ref(0);
</script>

<template>
  <main class="shell">
    <section class="panel">
      <span class="tag">Vue 3 + Vite</span>
      <h1>${safeName}</h1>
      <p>Reactive Vue SFC running inside WebContainer.</p>
      <button type="button" @click="count++">Count: {{ count }}</button>
    </section>
  </main>
</template>
`,
        },
        {
          path: "/src/style.css",
          content: `body {
  margin: 0;
  min-height: 100vh;
  background: #090d16;
  color: #f1f5f9;
  font-family: system-ui, -apple-system, sans-serif;
}

.shell {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 1.5rem;
}

.panel {
  max-width: 440px;
  width: 100%;
  padding: 2rem;
  border-radius: 12px;
  background: #111827;
  border: 1px solid #1f2937;
  text-align: center;
}

.tag {
  display: inline-block;
  padding: 0.25rem 0.65rem;
  border-radius: 999px;
  font-size: 0.75rem;
  background: rgba(52, 211, 153, 0.15);
  color: #34d399;
}

button {
  margin-top: 1rem;
  padding: 0.6rem 1.2rem;
  border: none;
  border-radius: 8px;
  background: #34d399;
  color: #022c22;
  font-weight: 600;
  cursor: pointer;
}
`,
        },
      ];

      if (isTs) {
        files.push({
          path: "/tsconfig.json",
          content: JSON.stringify(
            {
              compilerOptions: {
                target: "ES2020",
                module: "ESNext",
                moduleResolution: "bundler",
                strict: true,
                jsx: "preserve",
                skipLibCheck: true,
              },
              include: ["src/**/*.ts", "src/**/*.vue"],
            },
            null,
            2
          ),
        });
      }

      return withLanguages(files);
    }

    case "nextjs":
    case "nextjs-fullstack": {
      const fullstack = templateId === "nextjs-fullstack";
      const pageExt = isTs ? "tsx" : "jsx";
      const codeExt = isTs ? "ts" : "js";
      const files: TemplateFileSpec[] = [
        {
          path: "/package.json",
          content: JSON.stringify(
            {
              name: pkgName,
              version: "0.1.0",
              private: true,
              scripts: {
                dev: "next dev -H 0.0.0.0 -p 3000",
                build: "next build",
                start: "next start -p 3000",
                test: "node --test",
              },
              dependencies: {
                next: "14.2.25",
                react: "^18.3.1",
                "react-dom": "^18.3.1",
              },
              devDependencies: isTs
                ? {
                    "@types/node": "^20.17.10",
                    "@types/react": "^18.3.12",
                    "@types/react-dom": "^18.3.1",
                    typescript: "^5.6.3",
                  }
                : {},
            },
            null,
            2
          ),
        },
        {
          path: "/next.config.mjs",
          content: `/** @type {import("next").NextConfig} */
const nextConfig = {};

export default nextConfig;
`,
        },
        {
          path: `/src/app/layout.${pageExt}`,
          content: `import "./globals.css";
${isTs ? 'import type { ReactNode } from "react";\n' : ""}
export const metadata = {
  title: "${projectName.replace(/"/g, '\\"')}",
  description: "Generated with DevSync WebContainer workspace",
};

export default function RootLayout({ children }${isTs ? ": { children: ReactNode }" : ""}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
`,
        },
        {
          path: "/src/app/globals.css",
          content: `* {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-height: 100vh;
  background: #090d16;
  color: #e2e8f0;
  font-family: system-ui, -apple-system, sans-serif;
}

main {
  max-width: 720px;
  margin: 0 auto;
  padding: 3rem 1.5rem;
}

.card {
  border-radius: 12px;
  border: 1px solid #1e293b;
  background: #0f172a;
  padding: 1.5rem;
  margin-top: 1.25rem;
}

button, input {
  font: inherit;
  border-radius: 8px;
}

button {
  padding: 0.55rem 1rem;
  border: none;
  background: #38bdf8;
  color: #082f49;
  font-weight: 600;
  cursor: pointer;
}

input {
  padding: 0.55rem 0.75rem;
  border: 1px solid #334155;
  background: #020617;
  color: #f8fafc;
}
`,
        },
      ];

      if (fullstack) {
        files.push(
          {
            path: `/src/lib/store.${codeExt}`,
            content: `${isTs ? "export interface TaskItem {\n  id: string;\n  title: string;\n  createdAt: string;\n}\n\n" : ""}const tasks${isTs ? ": TaskItem[]" : ""} = [
  { id: "1", title: "Explore DevSync WebContainer runtime", createdAt: new Date().toISOString() },
];

export function listTasks() {
  return [...tasks];
}

export function addTask(title${isTs ? ": string" : ""}) {
  const item = {
    id: String(Date.now()),
    title: title.trim(),
    createdAt: new Date().toISOString(),
  };
  tasks.unshift(item);
  return item;
}
`,
          },
          {
            path: `/src/app/api/health/route.${codeExt}`,
            content: `export async function GET() {
  return Response.json({
    ok: true,
    service: "${pkgName}",
    databaseConfigured: Boolean(process.env.DATABASE_URL || process.env.MONGODB_URI),
    timestamp: new Date().toISOString(),
  });
}
`,
          },
          {
            path: `/src/app/api/tasks/route.${codeExt}`,
            content: `import { addTask, listTasks } from "@/lib/store";

export async function GET() {
  return Response.json({ tasks: listTasks() });
}

export async function POST(request${isTs ? ": Request" : ""}) {
  const body = await request.json().catch(() => null);
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  if (!title) {
    return Response.json({ error: "Task title is required" }, { status: 400 });
  }
  return Response.json({ task: addTask(title) }, { status: 201 });
}
`,
          },
          {
            path: `/src/app/page.${pageExt}`,
            content: `"use client";

import { useEffect, useState } from "react";

export default function HomePage() {
  const [tasks, setTasks] = useState${isTs ? "<Array<{ id: string; title: string }>>" : ""}([]);
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState("Loading...");

  const load = async () => {
    const [healthRes, tasksRes] = await Promise.all([
      fetch("/api/health"),
      fetch("/api/tasks"),
    ]);
    const health = await healthRes.json();
    const data = await tasksRes.json();
    setStatus(health.ok ? "API Connected" : "Degraded");
    setTasks(data.tasks ?? []);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleAdd = async (event${isTs ? ": React.FormEvent" : ""}) => {
    event.preventDefault();
    if (!title.trim()) return;
    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
    if (res.ok) {
      setTitle("");
      await load();
    }
  };

  return (
    <main>
      <h1>${safeName}</h1>
      <p>Full-stack Next.js App Router + API Routes ({status})</p>
      <div className="card">
        <form onSubmit={handleAdd} style={{ display: "flex", gap: "0.5rem" }}>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Add a task via /api/tasks..."
            style={{ flex: 1 }}
          />
          <button type="submit">Add</button>
        </form>
        <ul>
          {tasks.map((task) => (
            <li key={task.id}>{task.title}</li>
          ))}
        </ul>
      </div>
    </main>
  );
}
`,
          }
        );
      } else {
        files.push({
          path: `/src/app/page.${pageExt}`,
          content: `export default function HomePage() {
  return (
    <main>
      <h1>${safeName}</h1>
      <div className="card">
        <p>Next.js App Router project running inside DevSync WebContainer.</p>
      </div>
    </main>
  );
}
`,
        });
      }

      if (isTs) {
        files.push({
          path: "/tsconfig.json",
          content: JSON.stringify(
            {
              compilerOptions: {
                lib: ["dom", "dom.iterable", "esnext"],
                allowJs: true,
                skipLibCheck: true,
                strict: true,
                noEmit: true,
                esModuleInterop: true,
                module: "esnext",
                moduleResolution: "bundler",
                resolveJsonModule: true,
                isolatedModules: true,
                jsx: "preserve",
                incremental: true,
                plugins: [{ name: "next" }],
                paths: { "@/*": ["./src/*"] },
              },
              include: ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
              exclude: ["node_modules"],
            },
            null,
            2
          ),
        });
      }

      return withLanguages(files);
    }

    case "react-express": {
      const uiExt = isTs ? "tsx" : "jsx";
      const srvExt = isTs ? "ts" : "js";
      const files: TemplateFileSpec[] = [
        {
          path: "/package.json",
          content: JSON.stringify(
            {
              name: pkgName,
              version: "0.1.0",
              private: true,
              type: "module",
              scripts: {
                "dev:server": isTs
                  ? "tsx watch server/index.ts"
                  : "node server/index.js",
                "dev:client": "vite --host 0.0.0.0 --port 5173",
                dev: 'concurrently "npm run dev:server" "npm run dev:client"',
                build: "vite build",
                test: "node --test",
              },
              dependencies: {
                cors: "^2.8.5",
                express: "^4.21.2",
                react: "^18.3.1",
                "react-dom": "^18.3.1",
              },
              devDependencies: {
                "@vitejs/plugin-react": "^4.3.4",
                concurrently: "^9.1.0",
                vite: "^5.4.11",
                ...(isTs
                  ? {
                      "@types/cors": "^2.8.17",
                      "@types/express": "^4.17.21",
                      "@types/react": "^18.3.12",
                      "@types/react-dom": "^18.3.1",
                      tsx: "^4.19.2",
                      typescript: "^5.6.3",
                    }
                  : {}),
              },
            },
            null,
            2
          ),
        },
        {
          path: "/index.html",
          content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeName}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.${uiExt}"></script>
  </body>
</html>
`,
        },
        {
          path: isTs ? "/vite.config.ts" : "/vite.config.js",
          content: `import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:4000",
    },
  },
});
`,
        },
        {
          path: `/server/index.${srvExt}`,
          content: `import cors from "cors";
import express from "express";

const app = express();
const port = Number(process.env.PORT ?? 4000);

app.use(cors());
app.use(express.json());

const messages${isTs ? ": Array<{ id: number; text: string }>" : ""} = [
  { id: 1, text: "Hello from Express backend inside WebContainer!" },
];

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "${pkgName}-api",
    remoteDbConfigured: Boolean(process.env.DATABASE_URL || process.env.MONGODB_URI),
  });
});

app.get("/api/messages", (_req, res) => {
  res.json({ messages });
});

app.post("/api/messages", (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) {
    res.status(400).json({ error: "text is required" });
    return;
  }
  const entry = { id: Date.now(), text };
  messages.unshift(entry);
  res.status(201).json({ message: entry });
});

app.listen(port, "0.0.0.0", () => {
  console.log(\`Express API listening on http://localhost:\${port}\`);
});
`,
        },
        {
          path: `/src/main.${uiExt}`,
          content: `import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")${isTs ? "!" : ""}).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
`,
        },
        {
          path: `/src/App.${uiExt}`,
          content: `import { useEffect, useState } from "react";

export default function App() {
  const [messages, setMessages] = useState${isTs ? "<Array<{ id: number; text: string }>>" : ""}([]);
  const [text, setText] = useState("");
  const [error, setError] = useState${isTs ? "<string | null>" : ""}(null);

  const loadMessages = async () => {
    try {
      const res = await fetch("/api/messages");
      if (!res.ok) throw new Error("API unavailable");
      const data = await res.json();
      setMessages(data.messages ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    }
  };

  useEffect(() => {
    void loadMessages();
  }, []);

  const submit = async (event${isTs ? ": React.FormEvent" : ""}) => {
    event.preventDefault();
    if (!text.trim()) return;
    await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    setText("");
    await loadMessages();
  };

  return (
    <main style={{ maxWidth: 560, margin: "3rem auto", padding: "0 1.25rem", fontFamily: "system-ui" }}>
      <h1>${safeName}</h1>
      <p>React + Vite frontend proxying /api to Express on port 4000.</p>
      <form onSubmit={submit} style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Post message to Express API..."
          style={{ flex: 1, padding: 8 }}
        />
        <button type="submit">Send</button>
      </form>
      {error ? <p style={{ color: "#f87171" }}>{error}</p> : null}
      <ul>
        {messages.map((item) => (
          <li key={item.id}>{item.text}</li>
        ))}
      </ul>
    </main>
  );
}
`,
        },
        {
          path: "/src/index.css",
          content: `body {
  margin: 0;
  background: #090d16;
  color: #f8fafc;
}
input {
  border: 1px solid #334155;
  border-radius: 6px;
  background: #0f172a;
  color: #f8fafc;
}
button {
  padding: 0.5rem 1rem;
  border-radius: 6px;
  border: none;
  background: #38bdf8;
  color: #082f49;
  font-weight: 600;
  cursor: pointer;
}
`,
        },
      ];

      if (isTs) {
        files.push({
          path: "/tsconfig.json",
          content: JSON.stringify(
            {
              compilerOptions: {
                target: "ES2020",
                module: "ESNext",
                moduleResolution: "bundler",
                jsx: "react-jsx",
                strict: true,
                skipLibCheck: true,
                noEmit: true,
              },
              include: ["src", "server"],
            },
            null,
            2
          ),
        });
      }

      return withLanguages(files);
    }

    case "node-express-api": {
      const ext = isTs ? "ts" : "js";
      const files: TemplateFileSpec[] = [
        {
          path: "/package.json",
          content: JSON.stringify(
            {
              name: pkgName,
              version: "0.1.0",
              private: true,
              type: "module",
              scripts: {
                dev: isTs ? "tsx watch src/index.ts" : "node src/index.js",
                start: isTs ? "tsx src/index.ts" : "node src/index.js",
                test: "node --test",
              },
              dependencies: {
                cors: "^2.8.5",
                express: "^4.21.2",
              },
              devDependencies: isTs
                ? {
                    "@types/cors": "^2.8.17",
                    "@types/express": "^4.17.21",
                    "@types/node": "^20.17.10",
                    tsx: "^4.19.2",
                    typescript: "^5.6.3",
                  }
                : {},
            },
            null,
            2
          ),
        },
        {
          path: `/src/app.${ext}`,
          content: `import cors from "cors";
import express from "express";

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json());

  const items${isTs ? ": Array<{ id: number; name: string }>" : ""} = [
    { id: 1, name: "Starter Resource" },
  ];

  app.get("/", (_req, res) => {
    res.type("html").send(\`<!doctype html>
<html>
  <body style="font-family:system-ui;background:#0b1120;color:#e2e8f0;padding:2rem;">
    <h1>${safeName}</h1>
    <p>Express API server is running on port \${process.env.PORT ?? 4000}.</p>
    <ul>
      <li><code>GET /api/health</code></li>
      <li><code>GET /api/items</code></li>
      <li><code>POST /api/items</code></li>
    </ul>
  </body>
</html>\`);
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      service: "${pkgName}",
      remoteDatabaseConfigured: Boolean(process.env.DATABASE_URL || process.env.MONGODB_URI),
    });
  });

  app.get("/api/items", (_req, res) => {
    res.json({ items });
  });

  app.post("/api/items", (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name) {
      res.status(400).json({ error: "name is required" });
      return;
    }
    const item = { id: Date.now(), name };
    items.push(item);
    res.status(201).json({ item });
  });

  return app;
}
`,
        },
        {
          path: `/src/index.${ext}`,
          content: `import { createApp } from "./app${isTs ? "" : ".js"}";

const port = Number(process.env.PORT ?? 4000);
const app = createApp();

app.listen(port, "0.0.0.0", () => {
  console.log(\`Express API listening on http://localhost:\${port}\`);
});
`,
        },
        {
          path: "/test/health.test.mjs",
          content: `import test from "node:test";
import assert from "node:assert/strict";

test("environment defaults", () => {
  assert.equal(typeof process.version, "string");
});
`,
        },
      ];

      if (isTs) {
        files.push({
          path: "/tsconfig.json",
          content: JSON.stringify(
            {
              compilerOptions: {
                target: "ES2022",
                module: "ESNext",
                moduleResolution: "bundler",
                strict: true,
                skipLibCheck: true,
                noEmit: true,
              },
              include: ["src"],
            },
            null,
            2
          ),
        });
      }

      return withLanguages(files);
    }
  }
}

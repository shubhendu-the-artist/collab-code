import type {
  ProjectFramework,
  ProjectLanguageVariant,
  ProjectRuntimeConfig,
  ProjectTemplateId,
} from "@/types/domain";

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
    description:
      "Zero-build static web app with live instant HTML preview and console bridge.",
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
    description:
      "Modern React SPA powered by Vite with fast HMR inside WebContainer.",
    framework: "react",
    defaultVariant: "js",
    supportsVariantToggle: true,
    runtimeConfig: {
      installCommand: "npm install --no-audit --no-fund --prefer-offline",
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
    description:
      "Typed React 18 SPA with Vite, TypeScript config, and strict component structure.",
    framework: "react",
    defaultVariant: "ts",
    supportsVariantToggle: false,
    runtimeConfig: {
      installCommand: "npm install --no-audit --no-fund --prefer-offline",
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
    description:
      "Vue 3 Single File Component starter running directly inside WebContainer.",
    framework: "vue",
    defaultVariant: "js",
    supportsVariantToggle: true,
    runtimeConfig: {
      installCommand: "npm install --no-audit --no-fund --prefer-offline",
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
    description:
      "Next.js App Router frontend starter tuned for in-browser WebContainer execution.",
    framework: "nextjs",
    defaultVariant: "ts",
    supportsVariantToggle: true,
    runtimeConfig: {
      installCommand: "npm install --no-audit --no-fund --prefer-offline",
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
    description:
      "Next.js App Router UI + REST API routes + configurable remote database layer.",
    framework: "nextjs",
    defaultVariant: "ts",
    supportsVariantToggle: true,
    runtimeConfig: {
      installCommand: "npm install --no-audit --no-fund --prefer-offline",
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
    description:
      "Vite React frontend proxied to a live Node.js Express API backend in WebContainer.",
    framework: "express",
    defaultVariant: "js",
    supportsVariantToggle: true,
    runtimeConfig: {
      installCommand: "npm install --no-audit --no-fund --prefer-offline",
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
    description:
      "Express REST service with health endpoint, CRUD routes, tests, and interactive API landing page.",
    framework: "express",
    defaultVariant: "js",
    supportsVariantToggle: true,
    runtimeConfig: {
      installCommand: "npm install --no-audit --no-fund --prefer-offline",
      devCommand: "npm run dev",
      testCommand: "npm test",
      defaultPort: 4000,
      previewPath: "/",
    },
  },
];

export function getTemplateMetadata(
  templateId: ProjectTemplateId
): ProjectTemplateMetadata {
  return (
    PROJECT_TEMPLATES.find((template) => template.id === templateId) ??
    PROJECT_TEMPLATES[0]
  );
}

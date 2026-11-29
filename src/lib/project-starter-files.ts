import { Types } from "mongoose";
import { ProjectFileModel } from "@/models/project-file.model";

interface StarterFile {
  name: string;
  language: string;
  content: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getProjectStarterFiles(projectName: string): StarterFile[] {
  return [
    {
      name: "index.html",
      language: "html",
      content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(projectName)}</title>
  <link rel="stylesheet" href="style.css" />
</head>
<body>
  <h1>Hello, World!</h1>
  <p>Welcome to your new project.</p>
  <script src="script.js"></script>
</body>
</html>`,
    },
    {
      name: "style.css",
      language: "css",
      content: `/* Default stylesheet */
body {
  font-family: system-ui, sans-serif;
  margin: 0;
  padding: 2rem;
  line-height: 1.6;
}

h1 {
  color: #2563eb;
}
`,
    },
    {
      name: "script.js",
      language: "javascript",
      content: `// Default script
console.log("Hello from script.js");
`,
    },
  ];
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}

export async function ensureProjectStarterFiles(
  projectId: Types.ObjectId,
  projectName: string
) {
  let rootFolder;
  try {
    rootFolder = await ProjectFileModel.findOneAndUpdate(
      { projectId, path: "/", type: "folder" },
      {
        $set: { isDeleted: false },
        $unset: { deletedAt: 1 },
        $setOnInsert: {
          projectId,
          name: projectName,
          path: "/",
          type: "folder",
        },
      },
      { upsert: true, new: true }
    );
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    rootFolder = await ProjectFileModel.findOne({
      projectId,
      path: "/",
      type: "folder",
    });
    if (!rootFolder) throw error;
  }

  if (!rootFolder) {
    throw new Error("Failed to create project root folder");
  }

  const starterFiles = getProjectStarterFiles(projectName);
  const starterPaths = new Set(
    starterFiles.map((file) => `/${file.name}`)
  );
  const existingChildren = await ProjectFileModel.find({
    projectId,
    path: { $ne: "/" },
  })
    .select("path")
    .lean<{ path: string }[]>();
  const hasStarterFiles = existingChildren.some((file) =>
    starterPaths.has(file.path)
  );

  if (existingChildren.length > 0 && !hasStarterFiles) {
    return rootFolder;
  }

  for (const file of starterFiles) {
    const path = `/${file.name}`;
    if (existingChildren.some((existing) => existing.path === path)) continue;

    try {
      await ProjectFileModel.updateOne(
        { projectId, path },
        {
          $setOnInsert: {
            projectId,
            parentId: rootFolder._id,
            name: file.name,
            path,
            type: "file",
            language: file.language,
            content: file.content,
            sizeBytes: Buffer.byteLength(file.content, "utf8"),
          },
        },
        { upsert: true }
      );
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      const existing = await ProjectFileModel.exists({ projectId, path });
      if (!existing) throw error;
    }
  }

  return rootFolder;
}

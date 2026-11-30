import { createHash } from "node:crypto";
import { Server } from "@hocuspocus/server";
import * as Y from "yjs";
import { verifyCollabToken, type CollabTokenPayload } from "../src/lib/collab-token";
import { connectToDatabase } from "../src/lib/db";
import { getServerEnv } from "../src/lib/env";
import { canManageFiles } from "../src/lib/rbac";
import { ProjectFileModel } from "../src/models/project-file.model";
import { YjsDocumentModel } from "../src/models/yjs-document.model";

interface CollabConnectionContext {
  user: CollabTokenPayload;
  projectId: string;
  fileId: string;
}

const DOC_NAME_REGEX = /^project:([a-f\d]{24}):file:([a-f\d]{24})$/i;

function parseDocumentName(docName: string): {
  projectId: string;
  fileId: string;
} | null {
  const match = DOC_NAME_REGEX.exec(docName);
  if (!match) return null;
  return { projectId: match[1], fileId: match[2] };
}

const env = getServerEnv();

const server = new Server<CollabConnectionContext>({
  port: env.HOCUSPOCUS_PORT,
  debounce: 1000,
  maxDebounce: 5000,

  async onAuthenticate(data) {
    const payload = verifyCollabToken(data.token);
    if (!payload) {
      throw new Error("Unauthorized collaboration token");
    }

    const parsedDoc = parseDocumentName(data.documentName);
    if (!parsedDoc || parsedDoc.projectId !== payload.projectId) {
      throw new Error("Document access denied");
    }

    if (!canManageFiles(payload.role)) {
      data.connectionConfig.readOnly = true;
    }

    return {
      user: payload,
      projectId: parsedDoc.projectId,
      fileId: parsedDoc.fileId,
    };
  },

  async onLoadDocument(data) {
    const parsedDoc = parseDocumentName(data.documentName);
    if (!parsedDoc) {
      throw new Error("Invalid document name");
    }

    await connectToDatabase();

    const persisted = await YjsDocumentModel.findOne({
      docName: data.documentName,
    }).lean<{ state: Buffer } | null>();

    if (persisted?.state) {
      const update = new Uint8Array(persisted.state);
      Y.applyUpdate(data.document, update);
      return data.document;
    }

    const file = await ProjectFileModel.findOne({
      _id: parsedDoc.fileId,
      projectId: parsedDoc.projectId,
      type: "file",
      isDeleted: false,
    }).lean<{ content?: string } | null>();

    if (file?.content) {
      const ytext = data.document.getText("monaco");
      if (ytext.length === 0) {
        ytext.insert(0, file.content);
      }
    }

    return data.document;
  },

  async onStoreDocument(data) {
    const parsedDoc = parseDocumentName(data.documentName);
    if (!parsedDoc) return;

    await connectToDatabase();

    const state = Buffer.from(Y.encodeStateAsUpdate(data.document));
    const textContent = data.document.getText("monaco").toString();
    const contentHash = createHash("sha256")
      .update(textContent, "utf8")
      .digest("hex");
    const sizeBytes = Buffer.byteLength(textContent, "utf8");
    const updatedBy = data.lastContext?.user?.userId;

    await Promise.all([
      YjsDocumentModel.findOneAndUpdate(
        { docName: data.documentName },
        {
          $set: {
            projectId: parsedDoc.projectId,
            fileId: parsedDoc.fileId,
            docName: data.documentName,
            state,
            ...(updatedBy ? { updatedBy } : {}),
          },
          $inc: { version: 1 },
        },
        { upsert: true, returnDocument: "after" }
      ),
      ProjectFileModel.updateOne(
        {
          _id: parsedDoc.fileId,
          projectId: parsedDoc.projectId,
          type: "file",
          isDeleted: false,
        },
        {
          $set: {
            content: textContent,
            sizeBytes,
            contentHash,
          },
        }
      ),
    ]);
  },
});

server.listen().then(() => {
  console.log(`[DevSync Collab] Hocuspocus listening on ws://localhost:${env.HOCUSPOCUS_PORT}`);
});

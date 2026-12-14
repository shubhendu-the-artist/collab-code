import { loadEnvConfig } from "@next/env";
import mongoose from "mongoose";
import type { Collection, Db, Document, ObjectId } from "mongodb";

loadEnvConfig(process.cwd());

type LegacyWorkspace = {
  _id: ObjectId;
  ownerId?: ObjectId;
};

type LegacyGroup = {
  _id: ObjectId;
  workspaceId?: ObjectId;
};

type LegacyProject = {
  _id: ObjectId;
  slug?: string;
  ownerId?: ObjectId;
  workspaceId?: ObjectId;
  groupId?: ObjectId;
  users?: ObjectId[];
  createdAt?: Date;
};

type LegacyMembership = {
  _id: ObjectId;
  userId?: ObjectId;
  workspaceId?: ObjectId;
  groupId?: ObjectId;
  projectId?: ObjectId;
  role?: string;
  joinedAt?: Date;
};

type LegacyInvitation = {
  _id: ObjectId;
  workspaceId?: ObjectId;
  groupId?: ObjectId;
  projectId?: ObjectId;
  projectIds?: ObjectId[];
  scope?: string;
  role?: string;
};

function objectId(value: unknown): ObjectId | null {
  if (value instanceof mongoose.Types.ObjectId) return value;
  if (typeof value === "string" && mongoose.Types.ObjectId.isValid(value)) {
    return new mongoose.Types.ObjectId(value);
  }
  return null;
}

function roleForProject(rawRole: string | undefined): "owner" | "admin" | "editor" | "viewer" {
  if (rawRole === "owner" || rawRole === "admin" || rawRole === "viewer") {
    return rawRole;
  }
  return "editor";
}

function roleForInvitation(rawRole: string | undefined): "admin" | "editor" | "viewer" {
  const role = roleForProject(rawRole);
  return role === "owner" ? "admin" : role;
}

async function archive(
  archiveCollection: Collection<Document>,
  kind: string,
  document: Document
): Promise<void> {
  await archiveCollection.updateOne(
    { kind, sourceId: document._id },
    { $setOnInsert: { kind, sourceId: document._id, document, archivedAt: new Date() } },
    { upsert: true }
  );
}

async function dropIndexesContaining<TSchema extends Document>(
  db: Db,
  collection: Collection<TSchema>,
  fields: string[]
): Promise<void> {
  const exists = await db
    .listCollections({ name: collection.collectionName }, { nameOnly: true })
    .hasNext();
  if (!exists) return;
  const indexes = await collection.indexes();
  for (const index of indexes) {
    if (index.name === "_id_") continue;
    const keys = Object.keys(index.key ?? {});
    if (keys.some((key) => fields.includes(key))) {
      await collection.dropIndex(index.name!);
    }
  }
}

async function dropCollectionIfExists(db: Db, name: string): Promise<void> {
  const exists = await db
    .listCollections({ name }, { nameOnly: true })
    .hasNext();
  if (exists) await db.dropCollection(name);
}

async function migrate(db: Db): Promise<void> {
  const projectsCollection = db.collection<LegacyProject>("projects");
  const workspaceCollection = db.collection<LegacyWorkspace>("workspaces");
  const groupsCollection = db.collection<LegacyGroup>("groups");
  const membershipCollection = db.collection<LegacyMembership>("memberships");
  const invitationsCollection = db.collection<LegacyInvitation>("invitations");
  const archiveCollection = db.collection<Document>("workspaceMigrationArchive");
  await archiveCollection.createIndex(
    { kind: 1, sourceId: 1 },
    { unique: true, name: "kind_sourceId_unique" }
  );

  const [workspaces, groups, projects, legacyMemberships] = await Promise.all([
    workspaceCollection.find().toArray(),
    groupsCollection.find().toArray(),
    projectsCollection.find().toArray(),
    membershipCollection.find({ workspaceId: { $exists: true } }).toArray(),
  ]);
  const workspaceById = new Map(
    workspaces.map((workspace) => [workspace._id.toString(), workspace])
  );
  const projectsByWorkspace = new Map<string, LegacyProject[]>();
  for (const project of projects) {
    const workspaceId = objectId(project.workspaceId)?.toString();
    if (!workspaceId) continue;
    const workspaceProjects = projectsByWorkspace.get(workspaceId) ?? [];
    workspaceProjects.push(project);
    projectsByWorkspace.set(workspaceId, workspaceProjects);
  }

  await dropIndexesContaining(db, projectsCollection, [
    "workspaceId",
    "groupId",
    "name",
  ]);
  await dropIndexesContaining(db, membershipCollection, ["workspaceId", "groupId"]);
  await dropIndexesContaining(db, invitationsCollection, [
    "workspaceId",
    "groupId",
    "projectId",
  ]);
  await dropIndexesContaining(
    db,
    db.collection<Document>("activities"),
    ["workspaceId"]
  );

  let migratedProjects = 0;
  let migratedMemberships = 0;
  const projectSlugs = new Set<string>();
  const projectsInStableOrder = [...projects].sort((a, b) =>
    a._id.toString().localeCompare(b._id.toString())
  );
  for (const project of projectsInStableOrder) {
    const projectId = project._id;
    let ownerId = objectId(project.ownerId);
    const workspaceId = objectId(project.workspaceId);
    const groupId = objectId(project.groupId);
    const workspace = workspaceId
      ? workspaceById.get(workspaceId.toString())
      : undefined;
    ownerId ??= objectId(workspace?.ownerId);

    const relevantMemberships = legacyMemberships.filter((membership) => {
      if (!workspaceId || objectId(membership.workspaceId)?.toString() !== workspaceId.toString()) {
        return false;
      }
      const membershipGroupId = objectId(membership.groupId);
      return (
        !membershipGroupId ||
        (groupId !== null && membershipGroupId.toString() === groupId.toString())
      );
    });
    ownerId ??=
      relevantMemberships.find((membership) => membership.role === "owner")
        ?.userId ?? null;
    const legacyUsers = (project.users ?? [])
      .map((userId) => objectId(userId))
      .filter((userId): userId is ObjectId => userId !== null);
    if (!ownerId && legacyUsers.length === 1) {
      ownerId = legacyUsers[0];
    }
    ownerId = objectId(ownerId);
    if (!ownerId) {
      throw new Error(
        `Cannot migrate project ${projectId.toString()}: no owner can be derived`
      );
    }

    const originalSlug = project.slug;
    const baseSlug =
      typeof originalSlug === "string" && originalSlug.length > 0
        ? originalSlug.slice(0, 50)
        : `project-${projectId.toString().slice(0, 8)}`;
    let slug = baseSlug;
    let suffix = 1;
    while (projectSlugs.has(`${ownerId.toString()}:${slug}`)) {
      const tail = `-${suffix++}`;
      slug = `${baseSlug.slice(0, 50 - tail.length)}${tail}`;
    }
    projectSlugs.add(`${ownerId.toString()}:${slug}`);
    if (slug !== originalSlug) {
      await archive(archiveCollection, "project-slug", {
        _id: projectId,
        ownerId,
        previousSlug: originalSlug,
        migratedSlug: slug,
      });
    }

    const rolesByUser = new Map<string, { userId: ObjectId; role: string; joinedAt: Date }>();
    for (const userId of legacyUsers) {
      rolesByUser.set(userId.toString(), {
        userId,
        role: "editor",
        joinedAt: project.createdAt ?? new Date(),
      });
    }
    for (const membership of relevantMemberships) {
      const userId = objectId(membership.userId);
      if (!userId) {
        throw new Error(
          `Cannot migrate membership ${membership._id.toString()}: userId is invalid`
        );
      }
      const role = roleForProject(membership.role);
      const key = userId.toString();
      const current = rolesByUser.get(key);
      const rank = { viewer: 1, editor: 2, admin: 3, owner: 4 };
      if (!current || rank[role] > rank[current.role as keyof typeof rank]) {
        rolesByUser.set(key, {
          userId,
          role,
          joinedAt: membership.joinedAt ?? new Date(),
        });
      }
    }
    rolesByUser.set(ownerId.toString(), {
      userId: ownerId,
      role: "owner",
      joinedAt: new Date(),
    });

    for (const member of rolesByUser.values()) {
      await membershipCollection.updateOne(
        { projectId, userId: member.userId },
        {
          $set: { role: member.role },
          $setOnInsert: {
            projectId,
            userId: member.userId,
            joinedAt: member.joinedAt,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          $unset: { workspaceId: "", groupId: "" },
        },
        { upsert: true }
      );
      migratedMemberships += 1;
    }
    await projectsCollection.updateOne(
      { _id: projectId },
      {
        $set: { ownerId, slug },
        $unset: { workspaceId: "", groupId: "", users: "" },
      }
    );
    migratedProjects += 1;
  }

  const invitations = await invitationsCollection.find().toArray();
  for (const invitation of invitations) {
    if (Array.isArray(invitation.projectIds) && invitation.projectIds.length > 0) {
      continue;
    }
    const projectIds = new Set<string>();
    const directProjectId = objectId(invitation.projectId);
    if (directProjectId) projectIds.add(directProjectId.toString());

    const workspaceId = objectId(invitation.workspaceId);
    if (workspaceId) {
      const workspaceProjects = projectsByWorkspace.get(workspaceId.toString()) ?? [];
      const groupId = objectId(invitation.groupId);
      for (const project of workspaceProjects) {
        if (!groupId || objectId(project.groupId)?.toString() === groupId.toString()) {
          projectIds.add(project._id.toString());
        }
      }
    }

    if (projectIds.size === 0) {
      await archive(archiveCollection, "invitation-without-project", invitation);
      await invitationsCollection.deleteOne({ _id: invitation._id });
      continue;
    }
    await invitationsCollection.updateOne(
      { _id: invitation._id },
      {
        $set: {
          projectIds: Array.from(projectIds, (id) => new mongoose.Types.ObjectId(id)),
          role: roleForInvitation(invitation.role),
        },
        $unset: {
          workspaceId: "",
          groupId: "",
          projectId: "",
          scope: "",
        },
      }
    );
  }

  const activities = db.collection<Document>("activities");
  const projectActivities = await activities
    .find({ workspaceId: { $exists: true }, projectId: { $exists: true } })
    .toArray();
  for (const activity of projectActivities) {
    const targetType =
      activity.targetType === "workspace"
        ? "project"
        : activity.targetType === "group"
          ? "member"
          : activity.targetType;
    await activities.updateOne(
      { _id: activity._id },
      { $set: { targetType }, $unset: { workspaceId: "" } }
    );
  }
  const workspaceActivities = await activities
    .find({ workspaceId: { $exists: true }, projectId: { $exists: false } })
    .toArray();
  for (const activity of workspaceActivities) {
    await archive(archiveCollection, "workspace-activity", activity);
    await activities.deleteOne({ _id: activity._id });
  }

  for (const collectionName of ["messages", "aiconversations"]) {
    const collection = db.collection<Document>(collectionName);
    await collection.updateMany(
      { workspaceId: { $exists: true } },
      { $unset: { workspaceId: "" } }
    );
  }

  for (const workspace of workspaces) {
    await archive(archiveCollection, "workspace", workspace);
  }
  for (const group of groups) {
    await archive(archiveCollection, "group", group);
  }
  for (const membership of legacyMemberships) {
    await archive(archiveCollection, "membership", membership);
  }

  await membershipCollection.deleteMany({ workspaceId: { $exists: true } });
  await projectsCollection.createIndex(
    { ownerId: 1, slug: 1 },
    { unique: true, name: "ownerId_1_slug_1" }
  );
  await membershipCollection.createIndex(
    { userId: 1, projectId: 1 },
    { unique: true, name: "userId_1_projectId_1" }
  );
  await dropCollectionIfExists(db, "workspaces");
  await dropCollectionIfExists(db, "groups");

  const users = db.collection<Document>("users");
  const existingUsers = await users.find().toArray();
  const usernames = new Set(
    existingUsers
      .map((user) => (typeof user.username === "string" ? user.username.toLowerCase() : null))
      .filter((username): username is string => username !== null)
  );
  for (const user of existingUsers) {
    if (typeof user.username === "string" && user.username.length >= 3) continue;
    const source =
      (typeof user.name === "string" ? user.name : "") ||
      (typeof user.email === "string" ? user.email.split("@")[0] : "");
    const base =
      source.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|[-_]+$/g, "").slice(0, 24) ||
      "user";
    let username = base.length >= 3 ? base : `${base}-user`;
    let suffix = 1;
    while (usernames.has(username)) {
      const tail = `-${suffix++}`;
      username = `${base.slice(0, 30 - tail.length)}${tail}`;
    }
    usernames.add(username);
    await users.updateOne({ _id: user._id }, { $set: { username } });
  }
  await users.createIndex({ username: 1 }, { unique: true, name: "username_1" });

  console.log(
    `Migrated ${migratedProjects} projects and ${migratedMemberships} project memberships.`
  );
}

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI must be configured before migration");
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB connection did not expose a database");
  await migrate(db);
}

main()
  .catch((error: unknown) => {
    console.error("Project migration failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });

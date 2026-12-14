"use client";

import * as React from "react";
import Link from "next/link";
import {
  FolderGit2,
  FolderPlus,
  Loader2,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { signOutAction } from "@/app/actions/auth";
import { DevSyncBrand } from "@/components/layout/devsync-brand";
import { EmptyState } from "@/components/feedback/empty-state";
import { RoleBadge } from "@/components/feedback/status-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { getTemplateMetadata, PROJECT_TEMPLATES } from "@/lib/project-template-metadata";
import type {
  HealthStatusPayload,
  ProjectLanguageVariant,
  ProjectRole,
  ProjectSummary,
  ProjectTemplateId,
  SessionUser,
} from "@/types/domain";

interface DashboardProject extends ProjectSummary {
  role: ProjectRole;
}

interface ProjectMember {
  id: string;
  name: string;
  username: string;
  email: string;
  avatarColor: string;
  role: ProjectRole;
  joinedAt: string;
}

interface ProjectInvitation {
  id: string;
  email: string;
  role: Exclude<ProjectRole, "owner">;
  token: string;
  expiresAt: string;
}

interface DashboardShellProps {
  currentUser: SessionUser | null;
  integrations: HealthStatusPayload["integrations"];
}

interface ProjectForm {
  name: string;
  description: string;
  template: ProjectTemplateId;
  languageVariant: ProjectLanguageVariant;
  isEmpty: boolean;
  aiPrompt: string;
}

const EMPTY_FORM: ProjectForm = {
  name: "",
  description: "",
  template: "static-html",
  languageVariant: "js",
  isEmpty: false,
  aiPrompt: "",
};

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(body.error ?? "The request could not be completed.");
  }
  return body;
}

function json(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

function projectUrl(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}`;
}

export function DashboardShell({
  currentUser,
  integrations,
}: DashboardShellProps) {
  const [projects, setProjects] = React.useState<DashboardProject[]>([]);
  const [loading, setLoading] = React.useState(Boolean(currentUser));
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [projectDialogOpen, setProjectDialogOpen] = React.useState(false);
  const [editingProject, setEditingProject] =
    React.useState<DashboardProject | null>(null);
  const [projectForm, setProjectForm] = React.useState<ProjectForm>(EMPTY_FORM);
  const [collaboratorProject, setCollaboratorProject] =
    React.useState<DashboardProject | null>(null);
  const [members, setMembers] = React.useState<ProjectMember[]>([]);
  const [invitations, setInvitations] = React.useState<ProjectInvitation[]>([]);
  const [inviteValue, setInviteValue] = React.useState("");
  const [inviteRole, setInviteRole] =
    React.useState<Exclude<ProjectRole, "owner">>("editor");
  const [inviteUrl, setInviteUrl] = React.useState<string | null>(null);
  const [collaboratorError, setCollaboratorError] = React.useState<string | null>(
    null
  );

  const loadProjects = React.useCallback(async () => {
    if (!currentUser) return;
    setLoading(true);
    setError(null);
    try {
      const allProjects: DashboardProject[] = [];
      let cursor: string | null = null;
      do {
        const query = new URLSearchParams({ limit: "100" });
        if (cursor) query.set("cursor", cursor);
        const page = await apiRequest<{
          projects: DashboardProject[];
          pagination: { hasMore: boolean; nextCursor: string | null };
        }>(`/api/projects?${query.toString()}`);
        allProjects.push(...page.projects);
        cursor = page.pagination.hasMore ? page.pagination.nextCursor : null;
      } while (cursor);
      setProjects(allProjects);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "Failed to load projects"
      );
    } finally {
      setLoading(false);
    }
  }, [currentUser]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadProjects();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadProjects]);

  const openProjectDialog = (project?: DashboardProject) => {
    setError(null);
    setEditingProject(project ?? null);
    setProjectForm(
      project
        ? {
            name: project.name,
            description: project.description ?? "",
            template: project.template ?? "static-html",
            languageVariant: project.languageVariant ?? "js",
            isEmpty: project.isEmpty ?? false,
            aiPrompt: "",
          }
        : EMPTY_FORM
    );
    setProjectDialogOpen(true);
  };

  const submitProject = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (editingProject) {
        await apiRequest(
          projectUrl(editingProject.id),
          json("PATCH", {
            name: projectForm.name,
            description: projectForm.description,
          })
        );
      } else {
        await apiRequest("/api/projects", json("POST", projectForm));
      }
      setProjectDialogOpen(false);
      await loadProjects();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save project");
    } finally {
      setSaving(false);
    }
  };

  const deleteProject = async (project: DashboardProject) => {
    if (!window.confirm(`Delete "${project.name}" and all of its project data?`)) {
      return;
    }
    setError(null);
    try {
      await apiRequest(projectUrl(project.id), { method: "DELETE" });
      setProjects((current) => current.filter((item) => item.id !== project.id));
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : "Could not delete project"
      );
    }
  };

  const openCollaborators = async (project: DashboardProject) => {
    setCollaboratorProject(project);
    setCollaboratorError(null);
    setInviteUrl(null);
    try {
      const memberRequest = apiRequest<{ members: ProjectMember[] }>(
        `${projectUrl(project.id)}/members`
      );
      const invitationRequest =
        project.role === "owner" || project.role === "admin"
          ? apiRequest<{ invitations: ProjectInvitation[] }>(
              `${projectUrl(project.id)}/invitations`
            )
          : Promise.resolve({ invitations: [] as ProjectInvitation[] });
      const [memberData, invitationData] = await Promise.all([
        memberRequest,
        invitationRequest,
      ]);
      setMembers(memberData.members);
      setInvitations(invitationData.invitations);
    } catch (loadError) {
      setCollaboratorError(
        loadError instanceof Error ? loadError.message : "Failed to load collaborators"
      );
    }
  };

  const inviteCollaborator = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!collaboratorProject) return;
    setSaving(true);
    setCollaboratorError(null);
    try {
      const result = await apiRequest<{ invitation: ProjectInvitation }>(
        `${projectUrl(collaboratorProject.id)}/invitations`,
        json("POST", { emailOrUsername: inviteValue, role: inviteRole })
      );
      setInvitations((current) => [result.invitation, ...current]);
      setInviteUrl(
        `${window.location.origin}/invite/${encodeURIComponent(result.invitation.token)}`
      );
      setInviteValue("");
    } catch (inviteError) {
      setCollaboratorError(
        inviteError instanceof Error ? inviteError.message : "Could not create invitation"
      );
    } finally {
      setSaving(false);
    }
  };

  const updateMemberRole = async (member: ProjectMember, role: string) => {
    if (!collaboratorProject) return;
    setCollaboratorError(null);
    try {
      await apiRequest(`${projectUrl(collaboratorProject.id)}/members`, {
        ...json("PATCH", { userId: member.id, role }),
      });
      setMembers((current) =>
        current.map((item) =>
          item.id === member.id ? { ...item, role: role as ProjectRole } : item
        )
      );
    } catch (updateError) {
      setCollaboratorError(
        updateError instanceof Error ? updateError.message : "Could not update member"
      );
    }
  };

  const removeMember = async (member: ProjectMember) => {
    if (!collaboratorProject) return;
    if (!window.confirm(`Remove @${member.username} from this project?`)) return;
    setCollaboratorError(null);
    try {
      await apiRequest(
        `${projectUrl(collaboratorProject.id)}/members?userId=${encodeURIComponent(member.id)}`,
        { method: "DELETE" }
      );
      setMembers((current) => current.filter((item) => item.id !== member.id));
    } catch (removeError) {
      setCollaboratorError(
        removeError instanceof Error ? removeError.message : "Could not remove member"
      );
    }
  };

  const revokeInvitation = async (invitation: ProjectInvitation) => {
    if (!collaboratorProject) return;
    setCollaboratorError(null);
    try {
      await apiRequest(
        `${projectUrl(collaboratorProject.id)}/invitations/${encodeURIComponent(invitation.id)}`,
        { method: "DELETE" }
      );
      setInvitations((current) =>
        current.filter((item) => item.id !== invitation.id)
      );
    } catch (revokeError) {
      setCollaboratorError(
        revokeError instanceof Error ? revokeError.message : "Could not revoke invitation"
      );
    }
  };

  const currentTemplate = getTemplateMetadata(projectForm.template);
  const canInviteAsAdmin = collaboratorProject?.role === "owner";

  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <DevSyncBrand subtitle="Independent collaborative projects" />
          <div className="flex items-center gap-3">
            {currentUser ? (
              <>
                <span className="hidden text-sm text-muted-foreground sm:inline">
                  {currentUser.name}
                </span>
                <form action={signOutAction}>
                  <Button variant="ghost" size="sm" type="submit" aria-label="Sign out">
                    <LogOut className="size-4" />
                    <span className="hidden sm:inline">Sign out</span>
                  </Button>
                </form>
              </>
            ) : (
              <Button asChild size="sm">
                <Link href="/login">
                  <LogIn className="size-4" />
                  Sign in
                </Link>
              </Button>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
        <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.18em] text-primary">
              DevSync projects
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight">
              Your projects
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Each project has independent files, chat, AI context, runtime, members, and permissions.
            </p>
          </div>
          {currentUser ? (
            <Button onClick={() => openProjectDialog()}>
              <Plus className="size-4" />
              New project
            </Button>
          ) : null}
        </section>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatusCard label="Database" ready={integrations.databaseConnected ?? integrations.databaseConfigured} />
          <StatusCard label="Authentication" ready={integrations.authConfigured} />
          <StatusCard label="AI assistant" ready={integrations.aiConfigured} />
          <StatusCard label="Realtime collaboration" ready={integrations.collabConfigured} />
        </div>

        {error ? <ErrorMessage>{error}</ErrorMessage> : null}

        {!currentUser ? (
          <EmptyState
            icon={FolderGit2}
            title="Sign in to manage projects"
            description="Create projects or accept project invitations after signing in."
          />
        ) : loading ? (
          <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" />
            Loading projects...
          </div>
        ) : projects.length === 0 ? (
          <EmptyState
            icon={FolderPlus}
            title="No projects yet"
            description="Create a project to start editing, running code, chatting, and collaborating."
            action={
              <Button onClick={() => openProjectDialog()}>
                <Plus className="size-4" />
                Create project
              </Button>
            }
          />
        ) : (
          <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {projects.map((project) => (
              <Card key={project.id} className="flex flex-col">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <CardTitle className="truncate text-base">{project.name}</CardTitle>
                      <CardDescription className="mt-1 line-clamp-2">
                        {project.description || getTemplateMetadata(project.template ?? "static-html").description}
                      </CardDescription>
                    </div>
                    <RoleBadge role={project.role} />
                  </div>
                </CardHeader>
                <CardContent className="mt-auto space-y-4">
                  <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                    <span className="rounded border border-border px-2 py-1">
                      {getTemplateMetadata(project.template ?? "static-html").name}
                    </span>
                    <span className="rounded border border-border px-2 py-1">
                      Updated {new Date(project.updatedAt).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button asChild size="sm" className="flex-1">
                      <Link href={`/projects/${encodeURIComponent(project.id)}`}>
                        Open project
                      </Link>
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label={`Manage collaborators for ${project.name}`}
                      onClick={() => void openCollaborators(project)}
                    >
                      <Users className="size-4" />
                    </Button>
                    {project.role === "owner" || project.role === "admin" ? (
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label={`Edit ${project.name}`}
                        onClick={() => openProjectDialog(project)}
                      >
                        <Pencil className="size-4" />
                      </Button>
                    ) : null}
                    {project.role === "owner" ? (
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label={`Delete ${project.name}`}
                        onClick={() => void deleteProject(project)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            ))}
          </section>
        )}
      </div>

      <Dialog open={projectDialogOpen} onOpenChange={setProjectDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editingProject ? "Edit project" : "Create a project"}</DialogTitle>
            <DialogDescription>
              Project data and collaborators are isolated from every other project.
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={(event) => void submitProject(event)}>
            <Field label="Project name">
              <Input
                required
                minLength={2}
                maxLength={80}
                value={projectForm.name}
                onChange={(event) =>
                  setProjectForm((form) => ({ ...form, name: event.target.value }))
                }
                placeholder="My project"
              />
            </Field>
            <Field label="Description">
              <Input
                maxLength={500}
                value={projectForm.description}
                onChange={(event) =>
                  setProjectForm((form) => ({ ...form, description: event.target.value }))
                }
                placeholder="What are you building?"
              />
            </Field>
            {!editingProject ? (
              <>
                <Field label="Starter">
                  <select
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={projectForm.template}
                    onChange={(event) =>
                      setProjectForm((form) => ({
                        ...form,
                        template: event.target.value as ProjectTemplateId,
                      }))
                    }
                  >
                    {PROJECT_TEMPLATES.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.name}
                      </option>
                    ))}
                  </select>
                </Field>
                {currentTemplate.supportsVariantToggle ? (
                  <Field label="Language">
                    <select
                      className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={projectForm.languageVariant}
                      onChange={(event) =>
                        setProjectForm((form) => ({
                          ...form,
                          languageVariant: event.target.value as ProjectLanguageVariant,
                        }))
                      }
                    >
                      <option value="js">JavaScript</option>
                      <option value="ts">TypeScript</option>
                    </select>
                  </Field>
                ) : null}
                <Field label="Optional AI generation prompt">
                  <textarea
                    className="min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    maxLength={4000}
                    value={projectForm.aiPrompt}
                    onChange={(event) =>
                      setProjectForm((form) => ({ ...form, aiPrompt: event.target.value }))
                    }
                    placeholder="Describe the starter code you want generated."
                  />
                </Field>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={projectForm.isEmpty}
                    onChange={(event) =>
                      setProjectForm((form) => ({ ...form, isEmpty: event.target.checked }))
                    }
                  />
                  Start with an empty file tree
                </label>
              </>
            ) : null}
            {error ? <ErrorMessage>{error}</ErrorMessage> : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setProjectDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="size-4 animate-spin" /> : null}
                {editingProject ? "Save changes" : "Create project"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(collaboratorProject)}
        onOpenChange={(open) => {
          if (!open) setCollaboratorProject(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              Collaborators{collaboratorProject ? ` — ${collaboratorProject.name}` : ""}
            </DialogTitle>
            <DialogDescription>
              Manage this project’s members and invite people by email or username.
            </DialogDescription>
          </DialogHeader>
          {collaboratorError ? <ErrorMessage>{collaboratorError}</ErrorMessage> : null}
          {collaboratorProject?.role === "owner" ||
          collaboratorProject?.role === "admin" ? (
          <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(event) => void inviteCollaborator(event)}>
            <Input
              required
              value={inviteValue}
              onChange={(event) => setInviteValue(event.target.value)}
              placeholder="Email address or username"
            />
            <select
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              value={inviteRole}
              onChange={(event) =>
                setInviteRole(event.target.value as Exclude<ProjectRole, "owner">)
              }
            >
              {canInviteAsAdmin ? <option value="admin">Admin</option> : null}
              <option value="editor">Editor</option>
              <option value="viewer">Viewer</option>
            </select>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : <UserPlus className="size-4" />}
              Invite
            </Button>
          </form>
          ) : null}
          {inviteUrl ? (
            <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">
              <p className="font-medium">Invitation created</p>
              <Link className="mt-1 block break-all text-primary underline" href={inviteUrl}>
                {inviteUrl}
              </Link>
            </div>
          ) : null}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Project members</h3>
            {members.map((member) => (
              <div key={member.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{member.name} <span className="text-muted-foreground">@{member.username}</span></p>
                  <p className="truncate text-xs text-muted-foreground">{member.email}</p>
                </div>
                <div className="flex items-center gap-2">
                  {member.role === "owner" ||
                  (member.role === "admin" && collaboratorProject?.role !== "owner") ? (
                    <RoleBadge role={member.role} />
                  ) : (
                    <>
                      <select
                        className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                        value={member.role}
                        onChange={(event) => void updateMemberRole(member, event.target.value)}
                      >
                        {member.role === "admin" && collaboratorProject?.role === "owner" ? (
                          <option value="admin">Admin</option>
                        ) : null}
                        <option value="editor">Editor</option>
                        <option value="viewer">Viewer</option>
                      </select>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${member.username}`}
                        onClick={() => void removeMember(member)}
                      >
                        <X className="size-4" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
            {members.length === 0 ? (
              <p className="text-sm text-muted-foreground">No collaborators yet.</p>
            ) : null}
          </section>
          {collaboratorProject?.role === "owner" ||
          collaboratorProject?.role === "admin" ? (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Pending invitations</h3>
            {invitations.map((invitation) => (
              <div key={invitation.id} className="flex items-center justify-between gap-2 rounded-md border border-border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm">{invitation.email}</p>
                  <p className="text-xs text-muted-foreground">
                    {invitation.role} · expires {new Date(invitation.expiresAt).toLocaleDateString()}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void revokeInvitation(invitation)}
                >
                  Revoke
                </Button>
              </div>
            ))}
            {invitations.length === 0 ? (
              <p className="text-sm text-muted-foreground">No pending invitations.</p>
            ) : null}
          </section>
          ) : null}
        </DialogContent>
      </Dialog>
    </main>
  );
}

function StatusCard({ label, ready }: { label: string; ready: boolean }) {
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-sm font-medium ${ready ? "text-emerald-400" : "text-muted-foreground"}`}>
        {ready ? "Available" : "Not configured"}
      </p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5 text-xs font-medium">
      <span>{label}</span>
      {children}
    </label>
  );
}

function ErrorMessage({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
      {children}
    </p>
  );
}

"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  Cpu,
  Database,
  FolderGit2,
  FolderPlus,
  KeyRound,
  Layers,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  Radio,
  ShieldCheck,
  Terminal,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { signOutAction } from "@/app/actions/auth";
import { DevSyncBrand } from "@/components/layout/devsync-brand";
import { EmptyState } from "@/components/feedback/empty-state";
import { RoleBadge } from "@/components/feedback/status-badge";
import { Badge } from "@/components/ui/badge";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useLayoutStore } from "@/stores/layout-store";
import {
  getTemplateMetadata,
  PROJECT_TEMPLATES,
} from "@/lib/project-template-metadata";
import type {
  GroupSummary,
  HealthStatusPayload,
  ProjectLanguageVariant,
  ProjectSummary,
  ProjectTemplateId,
  SessionUser,
  WorkspaceSummary,
  WorkspaceRole,
} from "@/types/domain";

interface DashboardShellProps {
  currentUser: SessionUser | null;
  workspaces?: WorkspaceSummary[];
  projects?: ProjectSummary[];
  groups?: GroupSummary[];
  integrations: HealthStatusPayload["integrations"];
}

type PendingModalAction =
  | "create-workspace"
  | "edit-workspace"
  | "create-project"
  | "edit-project"
  | "create-group"
  | "manage-group"
  | "invite-member"
  | null;

interface WorkspacePerson {
  id: string;
  userId: string;
  name: string;
  email: string;
  avatarColor: string;
  role: WorkspaceRole;
}

interface GroupPerson {
  id: string;
  name: string;
  email: string;
  avatarColor: string;
}

interface DashboardGroup extends GroupSummary {
  members?: GroupPerson[];
}

interface DashboardInvitation {
  id: string;
  email: string;
  role: WorkspaceRole;
  token: string;
  expiresAt: string;
  isRevoked: boolean;
  acceptedAt?: string;
}

interface DashboardForm {
  name: string;
  slug: string;
  description: string;
  email: string;
  role: "admin" | "developer" | "viewer";
  groupId: string;
  memberId: string;
  template: ProjectTemplateId;
  languageVariant: ProjectLanguageVariant;
  isEmpty: boolean;
  aiPrompt: string;
}

const EMPTY_FORM: DashboardForm = {
  name: "",
  slug: "",
  description: "",
  email: "",
  role: "developer",
  groupId: "",
  memberId: "",
  template: "static-html",
  languageVariant: "js",
  isEmpty: false,
  aiPrompt: "",
};

async function apiRequest<T>(
  url: string,
  init?: RequestInit
): Promise<T> {
  const response = await fetch(url, init);
  const body = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(body.error ?? "The request could not be completed.");
  }
  return body;
}

function toSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

export function DashboardShell({
  currentUser,
  workspaces: initialWorkspaces = [],
  projects: initialProjects = [],
  groups: initialGroups = [],
  integrations,
}: DashboardShellProps) {
  const activeWorkspaceId = useLayoutStore((state) => state.activeWorkspaceId);
  const setActiveWorkspaceId = useLayoutStore(
    (state) => state.setActiveWorkspaceId
  );
  const [workspaces, setWorkspaces] = React.useState(initialWorkspaces);
  const [projects, setProjects] = React.useState(initialProjects);
  const [groups, setGroups] = React.useState<DashboardGroup[]>(initialGroups);
  const [members, setMembers] = React.useState<WorkspacePerson[]>([]);
  const [invitations, setInvitations] =
    React.useState<DashboardInvitation[]>([]);
  const [modalAction, setModalAction] =
    React.useState<PendingModalAction>(null);
  const [form, setForm] = React.useState<DashboardForm>(EMPTY_FORM);
  const [editingProject, setEditingProject] =
    React.useState<ProjectSummary | null>(null);
  const [editingGroup, setEditingGroup] =
    React.useState<DashboardGroup | null>(null);
  const [generatedInviteUrl, setGeneratedInviteUrl] =
    React.useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [loading, setLoading] = React.useState(Boolean(currentUser));
  const [error, setError] = React.useState<string | null>(null);

  const selectedWorkspace = React.useMemo(
    () =>
      workspaces.find((workspace) => workspace.id === activeWorkspaceId) ??
      workspaces[0] ??
      null,
    [workspaces, activeWorkspaceId]
  );
  const workspaceId = selectedWorkspace?.id;
  const canManageWorkspace = selectedWorkspace
    ? selectedWorkspace.role === "owner" || selectedWorkspace.role === "admin"
    : false;
  const canCreateProjects = selectedWorkspace
    ? selectedWorkspace.role !== "viewer"
    : false;

  React.useEffect(() => {
    if (!currentUser) return;

    let active = true;
    void apiRequest<{ workspaces: WorkspaceSummary[] }>("/api/workspaces")
      .then(({ workspaces: nextWorkspaces }) => {
        if (!active) return;
        setWorkspaces(nextWorkspaces);
        const selected = nextWorkspaces.find(
          (workspace) => workspace.id === activeWorkspaceId
        );
        if (!selected && nextWorkspaces[0]) {
          setActiveWorkspaceId(nextWorkspaces[0].id);
        } else if (nextWorkspaces.length === 0) {
          setLoading(false);
        }
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Failed to load workspaces"
          );
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [activeWorkspaceId, currentUser, setActiveWorkspaceId]);

  React.useEffect(() => {
    if (!workspaceId) return;

    let active = true;
    void Promise.all([
      apiRequest<{ projects: ProjectSummary[] }>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/projects`
      ),
      apiRequest<{ groups: DashboardGroup[] }>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/groups`
      ),
      apiRequest<{ members: WorkspacePerson[] }>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/members`
      ),
      canManageWorkspace
        ? apiRequest<{ invitations: DashboardInvitation[] }>(
            `/api/workspaces/${encodeURIComponent(workspaceId)}/invitations`
          )
        : Promise.resolve({ invitations: [] as DashboardInvitation[] }),
    ])
      .then(([projectData, groupData, memberData, invitationData]) => {
        if (!active) return;
        setProjects(projectData.projects);
        setGroups(groupData.groups);
        setMembers(memberData.members);
        setInvitations(invitationData.invitations);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Failed to load workspace data"
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [canManageWorkspace, workspaceId]);

  const openModal = (
    action: Exclude<PendingModalAction, null>,
    project?: ProjectSummary,
    group?: DashboardGroup
  ) => {
    setForm(
      project
        ? {
            ...EMPTY_FORM,
            name: project.name,
            slug: project.slug,
            description: project.description ?? "",
            groupId: project.groupId ?? "",
          }
        : group
          ? {
              ...EMPTY_FORM,
              name: group.name,
              description: group.description ?? "",
            }
          : action === "edit-workspace" && selectedWorkspace
            ? {
                ...EMPTY_FORM,
                name: selectedWorkspace.name,
                slug: selectedWorkspace.slug,
                description: selectedWorkspace.description ?? "",
              }
            : EMPTY_FORM
    );
    setEditingProject(project ?? null);
    setEditingGroup(group ?? null);
    setGeneratedInviteUrl(null);
    setCopiedInvite(false);
    setError(null);
    setModalAction(action);
  };

  const refreshWorkspaceData = async () => {
    if (!workspaceId) return;
    const [projectData, groupData, memberData, invitationData] =
      await Promise.all([
        apiRequest<{ projects: ProjectSummary[] }>(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/projects`
        ),
        apiRequest<{ groups: DashboardGroup[] }>(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/groups`
        ),
        apiRequest<{ members: WorkspacePerson[] }>(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/members`
        ),
        canManageWorkspace
          ? apiRequest<{ invitations: DashboardInvitation[] }>(
              `/api/workspaces/${encodeURIComponent(workspaceId)}/invitations`
            )
          : Promise.resolve({ invitations: [] as DashboardInvitation[] }),
      ]);
    setProjects(projectData.projects);
    setGroups(groupData.groups);
    setMembers(memberData.members);
    setInvitations(invitationData.invitations);
    setEditingGroup((current) =>
      current
        ? groupData.groups.find((group) => group.id === current.id) ?? current
        : current
    );
  };

  const submitModal = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !modalAction) return;
    setSaving(true);
    setError(null);
    try {
      const json = (method: "POST" | "PATCH", body: unknown): RequestInit => ({
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (modalAction === "create-workspace") {
        const { workspace } = await apiRequest<{ workspace: WorkspaceSummary }>(
          "/api/workspaces",
          json("POST", {
            name: form.name,
            slug: form.slug,
            description: form.description,
          })
        );
        setLoading(true);
        setProjects([]);
        setGroups([]);
        setMembers([]);
        setInvitations([]);
        setWorkspaces((current) => [workspace, ...current]);
        setActiveWorkspaceId(workspace.id);
        setModalAction(null);
        return;
      }

      if (!workspaceId) throw new Error("Select a workspace first.");
      const base = `/api/workspaces/${encodeURIComponent(workspaceId)}`;

      if (modalAction === "edit-workspace") {
        const { workspace } = await apiRequest<{ workspace: WorkspaceSummary }>(
          base,
          json("PATCH", {
            name: form.name,
            description: form.description,
          })
        );
        setWorkspaces((current) =>
          current.map((item) => (item.id === workspace.id ? workspace : item))
        );
        setModalAction(null);
      } else if (modalAction === "create-project") {
        const { project } = await apiRequest<{ project: ProjectSummary }>(
          `${base}/projects`,
          json("POST", {
            name: form.name,
            description: form.description,
            groupId: form.groupId || undefined,
            template: form.template,
            languageVariant: form.languageVariant,
            isEmpty: form.isEmpty,
            aiPrompt: form.aiPrompt.trim() || undefined,
          })
        );
        setProjects((current) => [project, ...current]);
        setWorkspaces((current) =>
          current.map((item) =>
            item.id === workspaceId
              ? { ...item, projectCount: item.projectCount + 1 }
              : item
          )
        );
        setModalAction(null);
      } else if (modalAction === "edit-project" && editingProject) {
        const { project } = await apiRequest<{ project: ProjectSummary }>(
          `${base}/projects/${encodeURIComponent(editingProject.id)}`,
          json("PATCH", {
            name: form.name,
            description: form.description,
          })
        );
        setProjects((current) =>
          current.map((item) => (item.id === project.id ? project : item))
        );
        setModalAction(null);
      } else if (modalAction === "create-group") {
        await apiRequest(`${base}/groups`, json("POST", {
          name: form.name,
          description: form.description,
        }));
        await refreshWorkspaceData();
        setModalAction(null);
      } else if (modalAction === "manage-group" && editingGroup) {
        await apiRequest(
          `${base}/groups/${encodeURIComponent(editingGroup.id)}`,
          json("PATCH", {
            name: form.name,
            description: form.description,
          })
        );
        await refreshWorkspaceData();
      } else if (modalAction === "invite-member") {
        const { invitation } = await apiRequest<{
          invitation: { inviteUrl: string };
        }>(
          `${base}/invitations`,
          json("POST", { email: form.email, role: form.role })
        );
        setGeneratedInviteUrl(invitation.inviteUrl);
        await refreshWorkspaceData();
      }
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "The request could not be completed."
      );
    } finally {
      setSaving(false);
    }
  };

  const updateMemberRole = async (
    member: WorkspacePerson,
    role: WorkspaceRole
  ) => {
    if (!workspaceId) return;
    setError(null);
    try {
      await apiRequest(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/members?userId=${encodeURIComponent(member.userId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role }),
        }
      );
      setMembers((current) =>
        current.map((item) =>
          item.userId === member.userId ? { ...item, role } : item
        )
      );
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? updateError.message
          : "Failed to update member role"
      );
    }
  };

  const removeMember = async (member: WorkspacePerson) => {
    if (!workspaceId || !window.confirm(`Remove ${member.name} from this workspace?`)) {
      return;
    }
    try {
      await apiRequest(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/members?userId=${encodeURIComponent(member.userId)}`,
        { method: "DELETE" }
      );
      setMembers((current) =>
        current.filter((item) => item.userId !== member.userId)
      );
      await refreshWorkspaceData();
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? removeError.message
          : "Failed to remove member"
      );
    }
  };

  const removeProject = async (project: ProjectSummary) => {
    if (
      !workspaceId ||
      !window.confirm(`Delete project "${project.name}" and its files?`)
    ) {
      return;
    }
    try {
      await apiRequest(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(project.id)}`,
        { method: "DELETE" }
      );
      setProjects((current) => current.filter((item) => item.id !== project.id));
      setWorkspaces((current) =>
        current.map((item) =>
          item.id === workspaceId
            ? { ...item, projectCount: Math.max(0, item.projectCount - 1) }
            : item
        )
      );
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "Failed to delete project"
      );
    }
  };

  const deleteWorkspace = async () => {
    if (
      !workspaceId ||
      selectedWorkspace?.role !== "owner" ||
      !window.confirm(
        `Delete workspace "${selectedWorkspace.name}" and all its projects and groups?`
      )
    ) {
      return;
    }
    try {
      await apiRequest(
        `/api/workspaces/${encodeURIComponent(workspaceId)}`,
        { method: "DELETE" }
      );
      const remaining = workspaces.filter(
        (workspace) => workspace.id !== workspaceId
      );
      setWorkspaces(remaining);
      setActiveWorkspaceId(remaining[0]?.id ?? null);
      setProjects([]);
      setGroups([]);
      setMembers([]);
      setInvitations([]);
      setLoading(Boolean(remaining[0]));
      setModalAction(null);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "Failed to delete workspace"
      );
    }
  };

  const deleteGroup = async () => {
    if (!workspaceId || !editingGroup) return;
    if (!window.confirm(`Delete group "${editingGroup.name}"?`)) return;
    try {
      await apiRequest(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/groups/${encodeURIComponent(editingGroup.id)}`,
        { method: "DELETE" }
      );
      setModalAction(null);
      await refreshWorkspaceData();
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "Failed to delete group"
      );
    }
  };

  const addGroupMember = async () => {
    if (!workspaceId || !editingGroup || !form.memberId) return;
    try {
      await apiRequest(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/groups/${encodeURIComponent(editingGroup.id)}/members`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: form.memberId }),
        }
      );
      await refreshWorkspaceData();
      setForm((current) => ({ ...current, memberId: "" }));
    } catch (addError) {
      setError(
        addError instanceof Error ? addError.message : "Failed to add group member"
      );
    }
  };

  const removeGroupMember = async (member: GroupPerson) => {
    if (!workspaceId || !editingGroup) return;
    try {
      await apiRequest(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/groups/${encodeURIComponent(editingGroup.id)}/members?userId=${encodeURIComponent(member.id)}`,
        { method: "DELETE" }
      );
      await refreshWorkspaceData();
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? removeError.message
          : "Failed to remove group member"
      );
    }
  };

  const revokeInvitation = async (invitation: DashboardInvitation) => {
    if (!workspaceId) return;
    try {
      await apiRequest(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/invitations/${encodeURIComponent(invitation.id)}`,
        { method: "DELETE" }
      );
      setInvitations((current) =>
        current.map((item) =>
          item.id === invitation.id ? { ...item, isRevoked: true } : item
        )
      );
    } catch (revokeError) {
      setError(
        revokeError instanceof Error
          ? revokeError.message
          : "Failed to revoke invitation"
      );
    }
  };

  const copyInviteLink = async () => {
    if (!generatedInviteUrl) return;
    try {
      await navigator.clipboard.writeText(generatedInviteUrl);
      setCopiedInvite(true);
    } catch {
      setError("Could not copy the invitation link. Copy it from the field.");
    }
  };

  const readinessItems = [
    {
      label: "MongoDB",
      configured: integrations.databaseConfigured,
      connected: integrations.databaseConnected,
      icon: Database,
      detail: !integrations.databaseConfigured
        ? "Set MONGODB_URI"
        : integrations.databaseConnected
        ? "Connected & responsive"
        : "Configured (connection failed)",
    },
    {
      label: "Auth.js",
      configured: integrations.authConfigured,
      connected: integrations.authConfigured,
      icon: KeyRound,
      detail: integrations.authConfigured
        ? currentUser
          ? `Signed in as ${currentUser.email}`
          : "AUTH_SECRET ready"
        : "Set AUTH_SECRET",
    },
    {
      label: "Nemotron AI",
      configured: integrations.aiConfigured,
      connected: integrations.aiConfigured,
      icon: Cpu,
      detail: integrations.aiConfigured
        ? "NVIDIA_API_KEY set"
        : "Set NVIDIA_API_KEY (Phase 7)",
    },
    {
      label: "Realtime Auth",
      configured: integrations.collabConfigured,
      connected: integrations.collabConfigured,
      icon: Radio,
      detail: integrations.collabConfigured
        ? "COLLAB_INTERNAL_SECRET set"
        : "Set COLLAB_INTERNAL_SECRET (Phases 5–6)",
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border bg-card/90 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <DevSyncBrand subtitle="Collaborative AI IDE" />
            <span className="hidden sm:inline-block h-5 w-px bg-border" />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="secondary"
                  size="sm"
                  className="max-w-56 justify-between gap-2"
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Layers className="size-3.5 text-primary shrink-0" />
                    <span className="truncate">
                      {selectedWorkspace
                        ? selectedWorkspace.name
                        : "No workspace selected"}
                    </span>
                  </span>
                  <ChevronDown className="size-3.5 text-muted-foreground shrink-0" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {workspaces.length === 0 ? (
                  <div className="px-2 py-3 text-xs text-muted-foreground">
                    No workspaces available yet. Authentication and workspace
                    persistence are wired in Phases 2–3.
                  </div>
                ) : (
                  workspaces.map((workspace) => (
                    <DropdownMenuItem
                      key={workspace.id}
                      onSelect={() => {
                        if (workspace.id !== workspaceId) {
                          setLoading(true);
                          setError(null);
                          setProjects([]);
                          setGroups([]);
                          setMembers([]);
                          setInvitations([]);
                        }
                        setActiveWorkspaceId(workspace.id);
                      }}
                      className="justify-between"
                    >
                      <span className="truncate">{workspace.name}</span>
                      {selectedWorkspace?.id === workspace.id ? (
                        <Check className="size-3.5 text-primary" />
                      ) : null}
                    </DropdownMenuItem>
                  ))
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            {currentUser ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Create workspace"
                title="Create workspace"
                onClick={() => openModal("create-workspace")}
              >
                <Plus className="size-4" />
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            {currentUser ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!canManageWorkspace}
                  onClick={() => openModal("invite-member")}
                >
                  <UserPlus className="size-3.5" />
                  <span className="hidden sm:inline">Invite</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!canCreateProjects}
                  onClick={() => openModal("create-project")}
                >
                  <FolderPlus className="size-3.5" />
                  <span className="hidden sm:inline">Create Project</span>
                </Button>
                <Button asChild size="sm">
                  <Link href="/workspace">
                    <Terminal className="size-3.5" />
                    <span className="hidden md:inline">Open IDE</span>
                  </Link>
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2 pl-2"
                    >
                      <span
                        className="size-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: currentUser.avatarColor }}
                      />
                      <span className="max-w-28 truncate text-xs">
                        {currentUser.name}
                      </span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    <DropdownMenuLabel className="space-y-0.5">
                      <p className="text-xs font-medium text-foreground truncate">
                        {currentUser.name}
                      </p>
                      <p className="text-[11px] font-normal text-muted-foreground truncate">
                        {currentUser.email}
                      </p>
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <form action={signOutAction}>
                      <button
                        type="submit"
                        className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-xs text-red-400 transition-colors hover:bg-accent"
                      >
                        <LogOut className="size-3.5" />
                        <span>Sign Out</span>
                      </button>
                    </form>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : (
              <>
                <Button asChild variant="outline" size="sm">
                  <Link href="/login">
                    <LogIn className="size-3.5" />
                    <span>Sign In</span>
                  </Link>
                </Button>
                <Button asChild size="sm">
                  <Link href="/register">
                    <UserPlus className="size-3.5" />
                    <span>Create Account</span>
                  </Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 px-4 py-6 sm:px-6">
        <section className="flex flex-col justify-between gap-4 rounded-lg border border-border bg-card p-5 sm:flex-row sm:items-center">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight text-foreground">
                {selectedWorkspace
                  ? selectedWorkspace.name
                  : "Workspace Dashboard"}
              </h1>
              {selectedWorkspace ? (
                <RoleBadge role={selectedWorkspace.role} />
              ) : (
                <Badge variant="outline">
                  {currentUser ? "Authenticated" : "Guest Preview"}
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground max-w-2xl">
              {selectedWorkspace?.description ??
                "Create workspaces, organize teams into groups, collaborate live in Monaco with Yjs, chat in real time, and review Nemotron AI diffs."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedWorkspace && canManageWorkspace ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => openModal("edit-workspace")}
              >
                <Pencil className="size-3.5" />
                Manage Workspace
              </Button>
            ) : null}
            {!selectedWorkspace && currentUser ? (
              <Button
                variant="default"
                size="sm"
                onClick={() => openModal("create-workspace")}
              >
                <Plus className="size-3.5" />
                Create Workspace
              </Button>
            ) : null}
            <Badge variant="secondary" className="font-mono text-[11px]">
              Next.js 16 + Tailwind v4
            </Badge>
            <Badge variant="default" className="font-mono text-[11px]">
              nvidia/nemotron-3-ultra-550b-a55b
            </Badge>
          </div>
        </section>

        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-8 flex flex-col">
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <div>
                <CardTitle>Recent Projects</CardTitle>
                <CardDescription>
                  Collaborative repositories inside the selected workspace
                </CardDescription>
              </div>
              <Button
                variant="outline"
                size="xs"
                disabled={!canCreateProjects}
                onClick={() => openModal("create-project")}
              >
                <FolderPlus className="size-3.5" />
                New Project
              </Button>
            </CardHeader>
            <CardContent className="flex-1">
              {loading ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  Loading workspace projects...
                </p>
              ) : projects.length === 0 ? (
                <EmptyState
                  icon={FolderGit2}
                  title="No projects yet"
                  description={
                    selectedWorkspace
                      ? "Create your first project in this workspace."
                      : "Create or join a workspace before adding a project."
                  }
                  action={
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!canCreateProjects}
                        onClick={() => openModal("create-project")}
                      >
                        <FolderPlus className="size-3.5" />
                        Create Project
                      </Button>
                    </div>
                  }
                />
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {projects.map((project) => (
                    <div
                      key={project.id}
                      className="group rounded-md border border-border bg-background/60 transition-colors hover:border-primary/50 hover:bg-accent/50"
                    >
                      <Link
                        href={{
                          pathname: "/workspace",
                          query: {
                            workspaceId: project.workspaceId,
                            projectId: project.id,
                          },
                        }}
                        className="block p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-sm text-foreground truncate">
                            {project.name}
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs text-muted-foreground line-clamp-2">
                          {project.description ?? "No project description."}
                        </p>
                      </Link>
                      {canManageWorkspace ? (
                        <div className="flex justify-end gap-1 border-t border-border px-2 py-1">
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => openModal("edit-project", project)}
                          >
                            <Pencil className="size-3" />
                            Edit
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="text-destructive"
                            onClick={() => void removeProject(project)}
                          >
                            <Trash2 className="size-3" />
                            Delete
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <div className="lg:col-span-4 space-y-6">
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <div>
                  <CardTitle>Groups & Members</CardTitle>
                  <CardDescription>
                    Access control & workspace teams
                  </CardDescription>
                </div>
                <div className="flex gap-1">
                  {canManageWorkspace ? (
                    <>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => openModal("create-group")}
                      >
                        <Plus className="size-3.5" />
                        Group
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => openModal("invite-member")}
                      >
                        <UserPlus className="size-3.5" />
                        Invite
                      </Button>
                    </>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent>
                {loading ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">
                    Loading groups...
                  </p>
                ) : groups.length === 0 ? (
                  <EmptyState
                    compact
                    icon={Users}
                    title="No groups yet"
                    description="Create a group to organize workspace collaborators."
                  />
                ) : (
                  <ul className="space-y-2">
                    {groups.map((group) => (
                      <li
                        key={group.id}
                        className="flex items-center justify-between rounded-md border border-border bg-background/50 px-3 py-2 text-xs"
                      >
                        <button
                          type="button"
                          disabled={!canManageWorkspace}
                          className="min-w-0 text-left font-medium text-foreground enabled:hover:text-primary disabled:cursor-default"
                          onClick={() => openModal("manage-group", undefined, group)}
                        >
                          <span className="block truncate">{group.name}</span>
                          <span className="text-[10px] font-normal text-muted-foreground">
                            Manage group
                          </span>
                        </button>
                        <Badge variant="secondary">{group.memberCount} members</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Workspace Members</CardTitle>
                <CardDescription>
                  Role assignments are enforced by the workspace API
                </CardDescription>
              </CardHeader>
              <CardContent>
                {members.length === 0 ? (
                  <EmptyState
                    compact
                    icon={Users}
                    title="No members loaded"
                    description="Workspace members will appear here."
                  />
                ) : (
                  <ul className="space-y-2">
                    {members.map((member) => {
                      const canManageMember =
                        canManageWorkspace &&
                        member.role !== "owner" &&
                        (selectedWorkspace?.role === "owner" ||
                          member.role !== "admin");
                      return (
                        <li
                          key={member.userId}
                          className="flex items-center gap-2 rounded-md border border-border bg-background/50 px-2.5 py-2"
                        >
                          <span
                            className="size-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: member.avatarColor }}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-medium">
                              {member.name}
                            </p>
                            <p className="truncate text-[10px] text-muted-foreground">
                              {member.email}
                            </p>
                          </div>
                          {canManageMember ? (
                            <>
                              <select
                                aria-label={`Role for ${member.name}`}
                                className="h-7 rounded border border-input bg-background px-1.5 text-[10px]"
                                value={member.role}
                                onChange={(event) =>
                                  void updateMemberRole(
                                    member,
                                    event.target.value as WorkspaceRole
                                  )
                                }
                              >
                                {selectedWorkspace?.role === "owner" ? (
                                  <option value="admin">Admin</option>
                                ) : null}
                                <option value="developer">Developer</option>
                                <option value="viewer">Viewer</option>
                              </select>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Remove ${member.name}`}
                                onClick={() => void removeMember(member)}
                              >
                                <Trash2 className="size-3.5 text-destructive" />
                              </Button>
                            </>
                          ) : (
                            <Badge variant="outline" className="text-[10px]">
                              {member.role}
                            </Badge>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>

            {canManageWorkspace ? (
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-sm">Pending Invitations</CardTitle>
                      <CardDescription>Share a secure, expiring link</CardDescription>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Create invitation"
                      onClick={() => openModal("invite-member")}
                    >
                      <Plus className="size-4" />
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  {invitations.filter(
                    (invitation) =>
                      !invitation.isRevoked &&
                      !invitation.acceptedAt &&
                      new Date(invitation.expiresAt) > new Date()
                  ).length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No pending invitations.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {invitations
                        .filter(
                          (invitation) =>
                            !invitation.isRevoked &&
                            !invitation.acceptedAt &&
                            new Date(invitation.expiresAt) > new Date()
                        )
                        .map((invitation) => (
                          <li
                            key={invitation.id}
                            className="flex items-center gap-2 rounded-md border border-border bg-background/50 px-2.5 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-medium">
                                {invitation.email}
                              </p>
                              <p className="text-[10px] text-muted-foreground">
                                {invitation.role} · expires{" "}
                                {new Date(invitation.expiresAt).toLocaleDateString()}
                              </p>
                            </div>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Revoke invitation for ${invitation.email}`}
                              onClick={() => void revokeInvitation(invitation)}
                            >
                              <Trash2 className="size-3.5 text-destructive" />
                            </Button>
                          </li>
                        ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            ) : null}

            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>Service Readiness</CardTitle>
                  <ShieldCheck className="size-4 text-primary" />
                </div>
                <CardDescription>
                  Server-side environment checks (no secrets exposed)
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {readinessItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.label}
                      className="flex items-center justify-between gap-2 rounded-md border border-border bg-background/50 px-3 py-2"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon className="size-3.5 text-muted-foreground shrink-0" />
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-foreground">
                            {item.label}
                          </p>
                          <p className="text-[11px] font-mono text-muted-foreground truncate">
                            {item.detail}
                          </p>
                        </div>
                      </div>
                      <Badge
                        variant={
                          !item.configured
                            ? "outline"
                            : item.connected
                            ? "success"
                            : "warning"
                        }
                      >
                        {!item.configured
                          ? "Pending"
                          : item.connected
                          ? "Ready"
                          : "Degraded"}
                      </Badge>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          </div>
        </section>
      </main>

      {error && !modalAction ? (
        <div
          role="alert"
          className="fixed bottom-4 right-4 z-40 flex max-w-md items-start gap-2 rounded-md border border-destructive/40 bg-card p-3 text-xs text-destructive shadow-lg"
        >
          <AlertCircle className="size-4 shrink-0" />
          <span>{error}</span>
          <button
            type="button"
            className="ml-2 underline"
            onClick={() => setError(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <Dialog
        open={modalAction !== null}
        onOpenChange={(open) => {
          if (!open && !saving) {
            setModalAction(null);
            setEditingProject(null);
            setEditingGroup(null);
          }
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {modalAction === "create-workspace"
                ? "Create Workspace"
                : modalAction === "edit-workspace"
                  ? "Manage Workspace"
                  : modalAction === "create-project"
                    ? "Create Project"
                    : modalAction === "edit-project"
                      ? "Edit Project"
                      : modalAction === "create-group"
                        ? "Create Group"
                        : modalAction === "manage-group"
                          ? `Manage ${editingGroup?.name ?? "Group"}`
                          : "Invite Collaborators"}
            </DialogTitle>
            <DialogDescription>
              Workspace changes and invitations are checked against your server-side role.
            </DialogDescription>
          </DialogHeader>

          {error ? (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-red-300"
            >
              <AlertCircle className="size-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          {modalAction === "manage-group" ? (
            <div className="mt-4 space-y-4">
              <form onSubmit={submitModal} className="space-y-3">
                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium">Group name</span>
                  <Input
                    value={form.name}
                    onChange={(event) =>
                      setForm((value) => ({ ...value, name: event.target.value }))
                    }
                    minLength={2}
                    maxLength={60}
                    required
                  />
                </label>
                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium">Description</span>
                  <textarea
                    value={form.description}
                    onChange={(event) =>
                      setForm((value) => ({
                        ...value,
                        description: event.target.value,
                      }))
                    }
                    maxLength={300}
                    rows={2}
                    className="w-full rounded-md border border-input bg-background/70 px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  />
                </label>
                <div className="flex justify-between gap-2">
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => void deleteGroup()}
                  >
                    <Trash2 className="size-3.5" />
                    Delete Group
                  </Button>
                  <Button type="submit" size="sm" disabled={saving}>
                    {saving ? "Saving..." : "Save Group"}
                  </Button>
                </div>
              </form>

              <div className="space-y-2 border-t border-border pt-3">
                <p className="text-xs font-medium">Group members</p>
                {(groups.find((group) => group.id === editingGroup?.id)?.members ??
                  editingGroup?.members ??
                  []).map((member) => (
                  <div
                    key={member.id}
                    className="flex items-center gap-2 rounded border border-border bg-background/50 px-2.5 py-2 text-xs"
                  >
                    <span
                      className="size-2 rounded-full"
                      style={{ backgroundColor: member.avatarColor }}
                    />
                    <span className="min-w-0 flex-1 truncate">{member.name}</span>
                    <span className="truncate text-muted-foreground">{member.email}</span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${member.name} from group`}
                      onClick={() => void removeGroupMember(member)}
                    >
                      <Trash2 className="size-3.5 text-destructive" />
                    </Button>
                  </div>
                ))}
                <div className="flex gap-2">
                  <select
                    aria-label="Select workspace member to add"
                    value={form.memberId}
                    onChange={(event) =>
                      setForm((value) => ({
                        ...value,
                        memberId: event.target.value,
                      }))
                    }
                    className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs"
                  >
                    <option value="">Select a workspace member</option>
                    {members
                      .filter(
                        (member) =>
                          !(groups
                            .find((group) => group.id === editingGroup?.id)
                            ?.members ?? editingGroup?.members ?? []
                          ).some((groupMember) => groupMember.id === member.userId)
                      )
                      .map((member) => (
                        <option key={member.userId} value={member.userId}>
                          {member.name} ({member.email})
                        </option>
                      ))}
                  </select>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!form.memberId}
                    onClick={() => void addGroupMember()}
                  >
                    Add
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <form onSubmit={submitModal} className="mt-4 space-y-3">
              {modalAction === "create-workspace" ||
              modalAction === "edit-workspace" ||
              modalAction === "create-project" ||
              modalAction === "edit-project" ||
              modalAction === "create-group" ? (
                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium">Name</span>
                  <Input
                    autoFocus
                    value={form.name}
                    onChange={(event) => {
                      const name = event.target.value;
                      setForm((value) => ({
                        ...value,
                        name,
                        ...(modalAction === "create-workspace" ||
                        modalAction === "create-project"
                          ? { slug: toSlug(name) }
                          : {}),
                      }));
                    }}
                    minLength={2}
                    maxLength={
                      modalAction === "create-group" ? 60 : 80
                    }
                    required
                  />
                </label>
              ) : null}

              {modalAction === "create-workspace" ? (
                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium">Slug</span>
                  <Input
                    value={form.slug}
                    onChange={(event) =>
                      setForm((value) => ({
                        ...value,
                        slug: toSlug(event.target.value),
                      }))
                    }
                    minLength={2}
                    maxLength={50}
                    pattern="[a-z0-9-]+"
                    required
                  />
                </label>
              ) : null}

              {modalAction === "create-project" && groups.length > 0 ? (
                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium">Group (optional)</span>
                  <select
                    value={form.groupId}
                    onChange={(event) =>
                      setForm((value) => ({
                        ...value,
                        groupId: event.target.value,
                      }))
                    }
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                  >
                    <option value="">No group</option>
                    {groups.map((group) => (
                      <option key={group.id} value={group.id}>
                        {group.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              {modalAction === "create-project" ? (
                <>
                  <label className="block space-y-1.5 text-xs">
                    <span className="font-medium">Template</span>
                    <select
                      value={form.template}
                      onChange={(event) => {
                        const template = event.target.value as ProjectTemplateId;
                        const metadata = getTemplateMetadata(template);
                        setForm((value) => ({
                          ...value,
                          template,
                          languageVariant: metadata.defaultVariant,
                        }));
                      }}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    >
                      {PROJECT_TEMPLATES.map((template) => (
                        <option key={template.id} value={template.id}>
                          {template.category === "static"
                            ? "Static"
                            : template.category === "frontend"
                              ? "Frontend"
                              : "Full-stack"}{" "}
                          - {template.name}
                        </option>
                      ))}
                    </select>
                    <span className="block text-[11px] text-muted-foreground">
                      {getTemplateMetadata(form.template).description}
                    </span>
                  </label>

                  {getTemplateMetadata(form.template).supportsVariantToggle ? (
                    <label className="block space-y-1.5 text-xs">
                      <span className="font-medium">Language</span>
                      <select
                        value={form.languageVariant}
                        onChange={(event) =>
                          setForm((value) => ({
                            ...value,
                            languageVariant: event.target.value as ProjectLanguageVariant,
                          }))
                        }
                        className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                      >
                        <option value="js">JavaScript</option>
                        <option value="ts">TypeScript</option>
                      </select>
                    </label>
                  ) : null}

                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={form.isEmpty}
                      onChange={(event) =>
                        setForm((value) => ({
                          ...value,
                          isEmpty: event.target.checked,
                        }))
                      }
                      className="size-4 accent-primary"
                    />
                    <span>Create an empty project without starter files</span>
                  </label>

                  <label className="block space-y-1.5 text-xs">
                    <span className="font-medium">Generate with AI (optional)</span>
                    <textarea
                      value={form.aiPrompt}
                      onChange={(event) =>
                        setForm((value) => ({
                          ...value,
                          aiPrompt: event.target.value,
                        }))
                      }
                      maxLength={4000}
                      rows={3}
                      disabled={form.isEmpty}
                      placeholder="Describe the application you want to generate..."
                      className="w-full rounded-md border border-input bg-background/70 px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50"
                    />
                    {form.aiPrompt.trim() ? (
                      <span className="block text-[11px] text-muted-foreground">
                        AI generation requires NVIDIA_API_KEY on the server.
                      </span>
                    ) : null}
                  </label>
                </>
              ) : null}

              {modalAction === "invite-member" ? (
                <>
                  <label className="block space-y-1.5 text-xs">
                    <span className="font-medium">Email address</span>
                    <Input
                      autoFocus
                      type="email"
                      value={form.email}
                      onChange={(event) =>
                        setForm((value) => ({
                          ...value,
                          email: event.target.value,
                        }))
                      }
                      required
                    />
                  </label>
                  <label className="block space-y-1.5 text-xs">
                    <span className="font-medium">Workspace role</span>
                    <select
                      value={form.role}
                      onChange={(event) =>
                        setForm((value) => ({
                          ...value,
                          role: event.target.value as DashboardForm["role"],
                        }))
                      }
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    >
                      {selectedWorkspace?.role === "owner" ? (
                        <option value="admin">Admin</option>
                      ) : null}
                      <option value="developer">Developer</option>
                      <option value="viewer">Viewer</option>
                    </select>
                  </label>
                </>
              ) : null}

              {modalAction !== "invite-member" ? (
                <label className="block space-y-1.5 text-xs">
                  <span className="font-medium">Description</span>
                  <textarea
                    value={form.description}
                    onChange={(event) =>
                      setForm((value) => ({
                        ...value,
                        description: event.target.value,
                      }))
                    }
                    maxLength={
                      modalAction === "create-group" ? 300 : 500
                    }
                    rows={3}
                    className="w-full rounded-md border border-input bg-background/70 px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                  />
                </label>
              ) : null}

              {generatedInviteUrl ? (
                <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-3">
                  <p className="text-xs font-medium text-foreground">
                    Invitation link created
                  </p>
                  <div className="flex gap-2">
                    <Input
                      readOnly
                      aria-label="Invitation link"
                      value={generatedInviteUrl}
                      className="font-mono text-[11px]"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon-sm"
                      aria-label="Copy invitation link"
                      onClick={() => void copyInviteLink()}
                    >
                      {copiedInvite ? (
                        <Check className="size-3.5" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Link expires in 7 days and can only be accepted by the invited email.
                  </p>
                </div>
              ) : null}

              <div className="flex justify-end gap-2 pt-1">
                {modalAction === "edit-workspace" &&
                selectedWorkspace?.role === "owner" ? (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={saving}
                    onClick={() => void deleteWorkspace()}
                  >
                    <Trash2 className="size-3.5" />
                    Delete Workspace
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={saving}
                  onClick={() => setModalAction(null)}
                >
                  Close
                </Button>
                <Button type="submit" size="sm" disabled={saving}>
                  {saving
                    ? "Saving..."
                    : modalAction === "invite-member"
                      ? generatedInviteUrl
                        ? "Create Another Link"
                        : "Create Invitation"
                      : modalAction === "edit-workspace" ||
                            modalAction === "edit-project"
                        ? "Save Changes"
                        : "Create"}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

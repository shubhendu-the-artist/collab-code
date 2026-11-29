import * as React from "react";
import {
  CheckCircle2,
  CircleDashed,
  Loader2,
  Wifi,
  WifiOff,
  AlertCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ROLE_LABELS } from "@/lib/constants";
import type {
  ConnectionStatus,
  SaveStatus,
  WorkspaceRole,
} from "@/types/domain";

export function SaveStatusBadge({ status }: { status: SaveStatus }) {
  switch (status) {
    case "saved":
      return (
        <Badge variant="success">
          <CheckCircle2 className="size-3" />
          Saved
        </Badge>
      );
    case "saving":
      return (
        <Badge variant="default">
          <Loader2 className="size-3 animate-spin" />
          Saving
        </Badge>
      );
    case "unsaved":
      return (
        <Badge variant="warning">
          <CircleDashed className="size-3" />
          Unsaved
        </Badge>
      );
    case "error":
      return (
        <Badge variant="destructive">
          <AlertCircle className="size-3" />
          Save error
        </Badge>
      );
  }
}

export function ConnectionStatusBadge({
  status,
}: {
  status: ConnectionStatus;
}) {
  switch (status) {
    case "connected":
      return (
        <Badge variant="success">
          <Wifi className="size-3" />
          Synced
        </Badge>
      );
    case "connecting":
      return (
        <Badge variant="default">
          <Loader2 className="size-3 animate-spin" />
          Connecting
        </Badge>
      );
    case "disconnected":
    case "offline":
      return (
        <Badge variant="outline">
          <WifiOff className="size-3" />
          {status === "offline" ? "Offline" : "Disconnected"}
        </Badge>
      );
  }
}

export function RoleBadge({ role }: { role: WorkspaceRole }) {
  const variant =
    role === "owner"
      ? "default"
      : role === "admin"
      ? "secondary"
      : "outline";

  return <Badge variant={variant}>{ROLE_LABELS[role]}</Badge>;
}

"use client";

import * as React from "react";
import { signOut } from "next-auth/react";
import {
  Image as ImageIcon,
  ImageMinus,
  Loader2,
  LogOut,
  Mail,
  UserCircle,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface ProfileDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: {
    id: string;
    name: string;
    email: string;
    avatar: string | null;
    avatarColor: string;
  };
}

export function ProfileDialog({
  open,
  onOpenChange,
  user,
}: ProfileDialogProps) {
  const [name, setName] = React.useState(user.name);
  const [username, setUsername] = React.useState("");
  const [avatar, setAvatar] = React.useState(user.avatar ?? "");
  const [avatarFile, setAvatarFile] = React.useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = React.useState(user.avatar ?? "");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);

  const handleAvatarChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Please select an image file.");
      return;
    }
    setAvatarFile(file);
    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = e.target?.result as string;
      setAvatarPreview(dataUrl);
      setAvatar(dataUrl);
    };
    reader.readAsDataURL(file);
  };

  const handleAvatarUrlChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    setAvatar(value);
    setAvatarPreview(value);
    setAvatarFile(null);
    setError(null);
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);

    try {
      const response = await fetch("/api/user/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, username, avatar: avatar || null }),
      });

      const result = await response.json();
      if (!response.ok) {
        setError(result.error ?? "Failed to update profile.");
        return;
      }

      setSuccess("Profile updated successfully.");
      setSubmitting(false);
    } catch {
      setError("Network error while updating profile.");
      setSubmitting(false);
    }
  };

  const handleLogout = () => {
    void signOut({ redirectTo: "/login" });
  };

  const avatarDisplay = avatarPreview || (
    <div className="flex items-center justify-center w-full h-full bg-secondary text-secondary-foreground rounded-full">
      <UserCircle className="size-12" />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px] overflow-hidden border-white/10 bg-card/95 p-6 backdrop-blur-md">
        <DialogHeader>
          <DialogTitle>Profile</DialogTitle>
          <DialogDescription>
            Update your account details and profile picture.
          </DialogDescription>
        </DialogHeader>

        <form className="space-y-5" onSubmit={handleSubmit}>
          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-red-300"
            >
              <X className="size-4 shrink-0 text-red-400 mt-0.5" />
              <span>{error}</span>
            </div>
          ) : null}

          {success ? (
            <div
              className="flex items-start gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-300"
            >
              <ImageMinus className="size-4 shrink-0 text-emerald-400 mt-0.5" />
              <span>{success}</span>
            </div>
          ) : null}

          <div className="flex flex-col items-center gap-4">
            <div
              className={cn(
                "relative size-24 rounded-full border border-border overflow-hidden",
                avatarPreview ? "bg-background" : "bg-secondary"
              )}
            >
              {avatarPreview ? (
                <img
                  src={avatarPreview}
                  alt="Profile avatar"
                  className="size-full object-cover"
                />
              ) : (
                avatarDisplay
              )}
              <label className="absolute bottom-1 right-1 flex items-center justify-center size-7 rounded-full bg-primary text-primary-foreground cursor-pointer hover:bg-primary/90 transition-colors">
                <ImageIcon className="size-3.5" />
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={handleAvatarChange}
                />
              </label>
            </div>

            <div className="w-full space-y-1.5">
              <label htmlFor="avatar-url" className="text-xs font-medium text-foreground">
                Profile picture URL
              </label>
              <Input
                id="avatar-url"
                type="url"
                value={avatar}
                onChange={handleAvatarUrlChange}
                placeholder="https://example.com/avatar.png"
                disabled={submitting || avatarFile !== null}
              />
              {avatarFile && (
                <p className="text-xs text-muted-foreground">
                  Selected file will be used as your avatar.
                </p>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="profile-name" className="block text-xs font-medium text-foreground">
              Full Name
            </label>
            <Input
              id="profile-name"
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={submitting}
              required
              minLength={2}
              maxLength={60}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="profile-username" className="block text-xs font-medium text-foreground">
              Username
            </label>
            <Input
              id="profile-username"
              type="text"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              disabled={submitting}
              minLength={3}
              maxLength={30}
              placeholder="username"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="profile-email" className="block text-xs font-medium text-foreground">
              Email Address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="profile-email"
                type="email"
                value={user.email}
                readOnly
                disabled={submitting}
                className="pl-8 bg-muted/50"
              />
            </div>
            <p className="text-[10px] text-muted-foreground">
              Email cannot be changed from the profile page.
            </p>
          </div>

          <div className="flex flex-col gap-3 pt-2">
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Saving...
                </>
              ) : (
                "Save changes"
              )}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleLogout}
              className="w-full"
              disabled={submitting}
            >
              <LogOut className="size-4 mr-2" />
              Sign out
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

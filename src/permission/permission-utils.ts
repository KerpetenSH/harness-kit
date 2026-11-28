import type { PermissionGrant } from "./types/permission.ts";

export function isPermission(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)*$/.test(value);
}

export function grants(grant: PermissionGrant, permission: string): boolean {
  return grant.every || grant.permissions.includes(permission);
}

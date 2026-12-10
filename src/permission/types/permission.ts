export type PermissionGrant =
  | { readonly group: string; readonly every: true }
  | { readonly group: string; readonly every: false; readonly permissions: readonly string[] };

export type PermissionGroupMap = Readonly<Record<string, readonly string[]>> & {
  readonly all?: never;
};

/** How `PermissionGroupSet.with` adds: `create: true` also takes a group the set does not have yet. */
export interface GroupAdditionOptions {
  readonly create?: boolean;
}

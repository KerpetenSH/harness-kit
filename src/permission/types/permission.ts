export type PermissionGrant =
  | { readonly group: string; readonly every: true }
  | { readonly group: string; readonly every: false; readonly permissions: readonly string[] };

export type PermissionGroupMap = Readonly<Record<string, readonly string[]>> & {
  readonly all?: never;
};

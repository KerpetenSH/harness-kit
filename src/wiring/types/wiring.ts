export interface DeclaredGroups {
  readonly declared: readonly (readonly [string, readonly string[]])[];
}

/** The permission of a tool's capability, or what the startup wiring refuses in that use of it. */
export type UsedPermission = { readonly permission: string } | { readonly problem: string };

/** One `@Use` of a harness's tool, with the permission of its capability. */
export interface PermissionNeed {
  readonly harness: string;
  readonly tool: string;
  readonly capability: string;
  readonly permission: string;
  readonly required: boolean;
}

/**
 * A capability the run's permission group does not give, in a run that starts all the same: an optional one reads
 * `undefined`; a required one of a harness with `toolsByGrant` hides its tool (`hidesTool`).
 */
export interface OptionalGap {
  readonly harness: string;
  readonly tool: string;
  readonly capability: string;
  readonly permission: string;
  readonly group: string;
  readonly hidesTool?: true;
}

import { PermissionGroupError } from "./PermissionGroupError.ts";
import type { GroupAdditionOptions, PermissionGrant, PermissionGroupMap } from "./types/permission.ts";

export class PermissionGroupSet {
  public static readonly ALL = "all";

  private readonly groups: PermissionGroupMap;

  public constructor(groups: PermissionGroupMap) {
    if (Object.hasOwn(groups, PermissionGroupSet.ALL))
      throw new PermissionGroupError(`the permission group "${PermissionGroupSet.ALL}" is built in`);

    this.groups = groups;
  }

  public get names(): readonly string[] {
    return [PermissionGroupSet.ALL, ...Object.keys(this.groups)];
  }

  public get declared(): readonly (readonly [string, readonly string[]])[] {
    return Object.entries(this.groups);
  }

  /**
   * A new set with the permissions of `additions` added to the groups of this one, which stays as it is. A group this
   * set does not have is refused unless `create` is `true`.
   */
  public with(additions: PermissionGroupMap, options: GroupAdditionOptions = {}): PermissionGroupSet {
    const merged = new Map<string, readonly string[]>(this.declared.map(([group, held]) => [group, [...held]]));

    for (const [group, permissions] of Object.entries(additions)) {
      if (group === PermissionGroupSet.ALL) {
        throw new PermissionGroupError(
          `the permission group "${PermissionGroupSet.ALL}" is built in and gives every permission already`,
        );
      }

      if (!Object.hasOwn(this.groups, group) && options.create !== true) {
        throw new PermissionGroupError(
          `unknown permission group ${JSON.stringify(group)}; known groups: ${this.names.join(", ")}. Pass { create: true } to add a group`,
        );
      }

      if (!Array.isArray(permissions)) {
        throw new PermissionGroupError(
          `the additions to the permission group ${JSON.stringify(group)} are no list of permissions`,
        );
      }

      merged.set(group, [...new Set([...(merged.get(group) ?? []), ...permissions])]);
    }

    return new PermissionGroupSet(Object.fromEntries(merged));
  }

  public check(name: string): void {
    if (name !== PermissionGroupSet.ALL && !Object.hasOwn(this.groups, name)) {
      throw new PermissionGroupError(
        `unknown permission group ${JSON.stringify(name)}; known groups: ${this.names.join(", ")}`,
      );
    }
  }

  public grant(name: string): PermissionGrant {
    this.check(name);

    if (name === PermissionGroupSet.ALL) return { group: name, every: true };

    return { group: name, every: false, permissions: [...(this.groups[name] ?? [])] };
  }
}

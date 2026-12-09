import { Capability } from "../../src/index.ts";

@Capability({ name: "skills", description: "Where the skills come from.", permission: "skills:read" })
export abstract class SkillSource {
  public abstract list(): readonly string[];
}

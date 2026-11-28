import { expect, spyOn, test } from "bun:test";
import { CapabilityBase, capabilitySpec, Run } from "@kerpetensh/harness-kit";
import { sdkRoundTrip } from "@kerpetensh/harness-kit/ai-sdk";

test("the two entry points share one copy of the kit's classes and registries", async () => {
  const give = spyOn(Run.prototype, "give");

  try {
    await sdkRoundTrip();

    expect(give, "the ./ai-sdk entry built its run with another copy of Run").toHaveBeenCalledTimes(1);

    const [probe, instance] = give.mock.calls[0] ?? [];

    if (probe === undefined) throw new Error("the round trip gave its run no class");

    expect(capabilitySpec(probe).name).toBe("probe");
    expect(instance).toBeInstanceOf(CapabilityBase);
  } finally {
    give.mockRestore();
  }
});

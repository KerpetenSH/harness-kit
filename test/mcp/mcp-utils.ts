import { join } from "node:path";
import { McpServer, type McpStdioTransport } from "../../src/mcp/index.ts";

const FAKE = join(import.meta.dir, "FakeMcpServer.ts");

/** An `McpServer` over the fake stdio server in `mode`, started with the Bun that runs the tests. */
export function fakeServer(
  mode = "plain",
  timeoutMs = 5000,
  extra: Omit<McpStdioTransport, "command" | "args"> = {},
): McpServer {
  const program = `import { FakeMcpServer } from ${JSON.stringify(FAKE)}; await new FakeMcpServer(${JSON.stringify(mode)}).serve();`;

  return new McpServer({
    name: "fake",
    timeoutMs,
    transport: { command: process.execPath, args: ["-e", program], ...extra },
  });
}

/** Whether the process `pid` is gone, asked again for up to two seconds. */
export async function gone(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }

    await Bun.sleep(50);
  }

  return false;
}

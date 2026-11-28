import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { CommandResult, ConsumerPlan, EntryPoint, PackageManifest } from "./types/smoke.ts";

const EXAMPLES = "examples";

const PACKAGE_TESTS = join("test", "package");

const MAIN_ENTRY_TEST = "main-entry.test.ts";

const TOOLS: readonly string[] = ["typescript", "@types/bun"];

const SHIPPED: readonly string[] = ["package/package.json", "package/README.md", "package/LICENSE"];

const RELATIVE_IMPORT = /\b(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g;

function record(value: unknown, label: string): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${label} is no object`);

  return value as Readonly<Record<string, unknown>>;
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value === "") throw new Error(`${label} is no text`);

  return value;
}

function entryPoints(exported: Readonly<Record<string, unknown>>): Readonly<Record<string, EntryPoint>> {
  const entries: Record<string, EntryPoint> = {};

  for (const [name, target] of Object.entries(exported)) {
    if (typeof target === "string") continue;

    const conditions = record(target, `package.json exports["${name}"]`);

    entries[name] = {
      types: text(conditions.types, `package.json exports["${name}"].types`),
      import: text(conditions.import, `package.json exports["${name}"].import`),
    };
  }

  if (Object.keys(entries).length === 0) throw new Error("package.json exports no entry point");

  return entries;
}

export function readManifest(root: string): PackageManifest {
  const manifest = record(JSON.parse(readFileSync(join(root, "package.json"), "utf8")), "package.json");

  if (manifest.dependencies !== undefined || manifest.bundledDependencies !== undefined) {
    throw new Error("package.json has dependencies; every package the kit imports is a peer dependency");
  }

  const peers = Object.keys(record(manifest.peerDependencies, "package.json peerDependencies"));
  const meta = record(manifest.peerDependenciesMeta, "package.json peerDependenciesMeta");

  const optionalPeers = peers.filter(
    (peer) => meta[peer] !== undefined && record(meta[peer], `package.json peerDependenciesMeta["${peer}"]`).optional,
  );

  const devDependencies: Record<string, string> = {};

  for (const [name, version] of Object.entries(record(manifest.devDependencies, "package.json devDependencies"))) {
    devDependencies[name] = text(version, `package.json devDependencies["${name}"]`);
  }

  return {
    name: text(manifest.name, "package.json name"),
    version: text(manifest.version, "package.json version"),
    entries: entryPoints(record(manifest.exports, "package.json exports")),
    requiredPeers: peers.filter((peer) => !optionalPeers.includes(peer)),
    optionalPeers,
    devDependencies,
  };
}

export function tarballName(name: string, version: string): string {
  return `${name.replace(/^@/, "").replace("/", "-")}-${version}.tgz`;
}

function command(argv: readonly string[], cwd: string): CommandResult {
  const result = Bun.spawnSync([...argv], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" });

  return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() };
}

function must(argv: readonly string[], cwd: string): CommandResult {
  const result = command(argv, cwd);

  if (result.code !== 0) {
    throw new Error(`${argv.join(" ")} ended with ${result.code} in ${cwd}:\n${`${result.out}\n${result.err}`.trim()}`);
  }

  return result;
}

/** Packs the repository with `bun pm pack`, which builds `dist` first, and gives the path of the tarball. */
export function packTarball(root: string, manifest: PackageManifest, destination: string): string {
  mkdirSync(destination, { recursive: true });
  must([process.execPath, "pm", "pack", "--destination", destination], root);

  const tarball = join(destination, tarballName(manifest.name, manifest.version));

  if (!existsSync(tarball)) throw new Error(`bun pm pack did not write ${tarball}`);

  return tarball;
}

/** The tarball holds the entry points, the README and the license, and beside them only files of `dist`. */
export function checkTarball(tarball: string, manifest: PackageManifest): number {
  const listed = must(["tar", "-tzf", tarball], dirname(tarball))
    .out.split("\n")
    .filter((line) => line !== "");

  const needed = Object.values(manifest.entries).flatMap((entry) => [entry.types, entry.import]);

  for (const path of [...SHIPPED, ...needed.map((file) => join("package", file))]) {
    if (!listed.includes(path)) throw new Error(`${tarball} has no ${path}`);
  }

  const stray = listed.filter((path) => !SHIPPED.includes(path) && !path.startsWith("package/dist/"));

  if (stray.length > 0) throw new Error(`${tarball} holds files outside dist: ${stray.join(", ")}`);

  return listed.length;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js") || file.endsWith(".d.ts"))
    .map((file) => join(dir, file));
}

/**
 * The relative imports of the installed JavaScript and declaration files that lead to no file. A JavaScript file
 * names the file itself; a declaration file names a module, whose declaration file stands beside it.
 */
export function unresolvedImports(dir: string): string[] {
  const problems: string[] = [];
  const files = sourceFiles(dir);

  if (files.length === 0) throw new Error(`${dir} holds no JavaScript and no declaration file`);

  for (const file of files) {
    for (const match of readFileSync(file, "utf8").matchAll(RELATIVE_IMPORT)) {
      const specifier = match[1] ?? "";
      const target = join(dirname(file), specifier);
      const found = file.endsWith(".d.ts") ? `${target.replace(/\.(?:ts|js)$/, "")}.d.ts` : target;

      if (!existsSync(found)) problems.push(`${relative(dir, file)} imports ${specifier}`);
    }
  }

  return problems;
}

function pinned(manifest: PackageManifest, names: readonly string[]): Record<string, string> {
  const versions: Record<string, string> = {};

  for (const name of names) {
    const version = manifest.devDependencies[name];

    if (version === undefined) throw new Error(`${name} has no version among the devDependencies to test with`);

    versions[name] = version;
  }

  return versions;
}

function consumerTsconfig(root: string): string {
  const tsconfig = record(JSON.parse(readFileSync(join(root, "tsconfig.json"), "utf8")), "tsconfig.json");

  const {
    allowImportingTsExtensions: _extensions,
    paths: _paths,
    ...options
  } = record(tsconfig.compilerOptions, "tsconfig.json compilerOptions");

  if (options.strict !== true || options.experimentalDecorators !== true) {
    throw new Error("tsconfig.json is not strict with experimentalDecorators, so the consumer would not be either");
  }

  return `${JSON.stringify({ compilerOptions: options, include: [EXAMPLES, "test"] }, null, 2)}\n`;
}

/**
 * Installs the tarball with the plan's peers into a new project, copies the examples and the plan's files of
 * `test/package/` into it, runs the tests among them there and type-checks the project with the repository's compiler
 * options, without `allowImportingTsExtensions` and without the `paths` that lead to `src`.
 */
export function runConsumer(root: string, work: string, tarball: string, plan: ConsumerPlan): void {
  const manifest = readManifest(root);
  const dir = join(work, plan.name);

  mkdirSync(join(dir, PACKAGE_TESTS), { recursive: true });

  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify(
      {
        name: plan.name,
        private: true,
        type: "module",
        dependencies: { [manifest.name]: tarball, ...pinned(manifest, plan.peers) },
        devDependencies: pinned(manifest, TOOLS),
      },
      null,
      2,
    )}\n`,
  );

  writeFileSync(join(dir, "tsconfig.json"), consumerTsconfig(root));
  cpSync(join(root, EXAMPLES), join(dir, EXAMPLES), { recursive: true });

  for (const file of plan.files) cpSync(join(root, PACKAGE_TESTS, file), join(dir, PACKAGE_TESTS, file));

  must([process.execPath, "install"], dir);

  const installed = join(dir, "node_modules", manifest.name);

  if (existsSync(join(installed, "node_modules"))) {
    throw new Error(
      `${manifest.name} was installed with packages of its own; the kit and its user share every package`,
    );
  }

  for (const name of plan.absent) {
    if (existsSync(join(dir, "node_modules", name))) {
      throw new Error(`${name} was installed into ${plan.name}, which is meant to run without it`);
    }
  }

  const unresolved = unresolvedImports(join(installed, "dist"));

  if (unresolved.length > 0)
    throw new Error(`the installed package has imports that lead nowhere:\n${unresolved.join("\n")}`);

  must([process.execPath, "test"], dir);
  must([join(dir, "node_modules", ".bin", "tsc"), "--noEmit"], dir);
}

function packageTestFiles(root: string): string[] {
  const files = readdirSync(join(root, PACKAGE_TESTS), { recursive: true, encoding: "utf8" }).filter((file) =>
    file.endsWith(".ts"),
  );

  if (!files.includes(MAIN_ENTRY_TEST)) throw new Error(`${PACKAGE_TESTS} has no ${MAIN_ENTRY_TEST}`);

  return files;
}

/**
 * Packs the package, or takes the given tarball, and installs it into two new projects. The first has only the
 * required peers and runs the test of the main entry, so that entry is shown to work without the model packages. The
 * second has every peer and runs all the tests of `test/package/`, which use both entry points in one process.
 */
export function smokeTest(root: string, given: string | undefined, report: (line: string) => void): void {
  const manifest = readManifest(root);
  const work = mkdtempSync(join(tmpdir(), "harness-kit-smoke-"));

  try {
    const tarball = given === undefined ? packTarball(root, manifest, join(work, "tarball")) : resolve(given);

    if (!existsSync(tarball)) throw new Error(`${tarball} is missing`);

    report(`${tarballName(manifest.name, manifest.version)} holds ${checkTarball(tarball, manifest)} files`);

    runConsumer(root, work, tarball, {
      name: "main-entry-only",
      peers: manifest.requiredPeers,
      files: [MAIN_ENTRY_TEST],
      absent: manifest.optionalPeers,
    });

    report(`the main entry installs, runs and type-checks without ${manifest.optionalPeers.join(", ")}`);

    runConsumer(root, work, tarball, {
      name: "both-entries",
      peers: [...manifest.requiredPeers, ...manifest.optionalPeers],
      files: packageTestFiles(root),
      absent: [],
    });

    report("both entry points install, run in one process and type-check");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export function runSmoke(root: string, args: readonly string[]): number {
  const parsed = parseArgs({ args: [...args], options: { tarball: { type: "string" } } });

  try {
    smokeTest(root, parsed.values.tarball, (line) => console.log(`smoke: ${line}`));
  } catch (error) {
    console.error(`smoke: ${error instanceof Error ? error.message : String(error)}`);

    return 1;
  }

  return 0;
}

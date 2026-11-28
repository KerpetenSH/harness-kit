import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

const SPECIFIER = /\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']|\bimport\s+["']([^"']+)["']/g;

export const ROOT = join(import.meta.dir, "..", "..");

/** The files of the repository that match the glob, as paths from its root, sorted. */
export function sources(pattern: string): string[] {
  return [...new Bun.Glob(pattern).scanSync({ cwd: ROOT })].sort();
}

export function sourceText(file: string): string {
  return readFileSync(join(ROOT, file), "utf8");
}

/** What a file imports and re-exports, type-only imports included: the specifiers as they are written. */
export function specifiers(file: string): string[] {
  return [...sourceText(file).matchAll(SPECIFIER)].map((match) => match[1] ?? match[2] ?? match[3] ?? "");
}

/** The file a relative specifier of `file` names, as a path from the root of the repository. */
export function importedFile(file: string, specifier: string): string {
  return normalize(join(dirname(file), specifier));
}

/** The package a bare specifier names: `ai` for `ai/test`, `@ai-sdk/openai` for `@ai-sdk/openai/internal`. */
export function packageName(specifier: string): string {
  const parts = specifier.split("/");

  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? specifier);
}

export function isBuiltin(specifier: string): boolean {
  return specifier.startsWith("node:") || specifier === "bun" || specifier.startsWith("bun:");
}

/**
 * Everything `entry` reaches through relative imports: the files, the entry included, and the packages they import,
 * builtin modules left out. Both lists are sorted.
 */
export function reach(entry: string): { readonly files: string[]; readonly packages: string[] } {
  const files = new Set<string>([entry]);
  const packages = new Set<string>();

  for (const file of files) {
    for (const specifier of specifiers(file)) {
      if (specifier.startsWith(".")) files.add(importedFile(file, specifier));
      else if (!isBuiltin(specifier)) packages.add(packageName(specifier));
    }
  }

  return { files: [...files].sort(), packages: [...packages].sort() };
}

/** The peer dependencies of the package, split into the required and the optional ones, each sorted. */
export function peers(): { readonly required: string[]; readonly optional: string[] } {
  const manifest = JSON.parse(sourceText("package.json")) as {
    peerDependencies: Record<string, string>;
    peerDependenciesMeta: Record<string, { optional?: boolean }>;
  };

  const names = Object.keys(manifest.peerDependencies).sort();
  const optional = names.filter((name) => manifest.peerDependenciesMeta[name]?.optional === true);

  return { required: names.filter((name) => !optional.includes(name)), optional };
}

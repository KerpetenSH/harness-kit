export interface CommandResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/** The entry point of the package under one export name: its JavaScript file and its declaration file. */
export interface EntryPoint {
  readonly types: string;
  readonly import: string;
}

/** The fields of the repository's `package.json` that the smoke test reads. */
export interface PackageManifest {
  readonly name: string;
  readonly version: string;
  readonly entries: Readonly<Record<string, EntryPoint>>;
  readonly requiredPeers: readonly string[];
  readonly optionalPeers: readonly string[];
  readonly devDependencies: Readonly<Record<string, string>>;
}

/**
 * One project that installs the tarball: its folder name, the peers it installs beside the package, the files of
 * `test/package/` it gets and the packages that must stay out of it.
 */
export interface ConsumerPlan {
  readonly name: string;
  readonly peers: readonly string[];
  readonly files: readonly string[];
  readonly absent: readonly string[];
}

# Releasing

`@kerpetensh/harness-kit` is one package on npm. Its version is the `version` in `package.json`.

Nobody writes the version by hand after 0.1.0. [Changesets](https://changesets.dev) raises it from the changeset files that pull requests add, and the `release` workflow publishes it.

## The first version, by hand

0.1.0 is published by hand: npm trusted publishing works only for a package that already exists on npm, so the workflow cannot publish the first version. There is no changeset file for it.

1. Push `master`. The `release` workflow runs the checks, builds the tarball and installs it into new projects. Its `publish` job then fails, because the package is not on npm yet; nothing is published.
2. Download the tarball of that run:

   ```sh
   gh run list --workflow release --branch master --limit 1
   gh run download <run-id> --name npm-tarball --dir tarball
   ```

3. Sign in with `npm login` and publish it:

   ```sh
   npm publish tarball/kerpetensh-harness-kit-0.1.0.tgz --access public
   ```

4. Set up trusted publishing, as the next section says.

## Trusted publishing

The workflow has no npm token. It publishes through npm trusted publishing, with provenance.

On npmjs.com, open the settings of `@kerpetensh/harness-kit` and add a trusted publisher: GitHub Actions, organization `KerpetenSH`, repository `harness-kit`, workflow `release.yml`. Do this shortly before a release: npm drops a new trusted publisher that has not published within 2 days.

## A release

1. **Pull requests add changesets.** A pull request that changes what a user of the package gets adds a file under `.changeset/` that says `patch`, `minor` or `major` and describes the change in a sentence or two. [.changeset/README.md](.changeset/README.md) shows the file.
2. **The version pull request opens by itself.** After every merge to `master`, the `release` workflow looks for changeset files. When there are some, it opens a pull request named `chore: version packages`, or updates the open one. That pull request raises the `version` in `package.json` by the largest bump among the files, moves their texts into `CHANGELOG.md` and removes the files.
3. **Merging it releases.** Merge the version pull request when the version should go out. The `release` workflow then runs the same jobs as every pull request: the checks, the build of the tarball, and an install of that tarball into new projects that run both entry points. It publishes the same tarball and creates the GitHub release `v<version>` with the section of `CHANGELOG.md` as its text.

Good to know:

- The workflow publishes whenever the version in `package.json` is not on npm yet. A version that is already on npm is skipped, so a failed run can be started again, and a merge without a new version publishes nothing.
- The version pull request is opened by GitHub Actions, and GitHub starts no checks on such a pull request. The checks run on `master` right after the merge, before anything is published.
- npm shows a new version a few minutes after it is published. An install right after a release can still fail with `No matching version found`.

## By hand, when the workflow cannot publish

Publish the tarball that the workflow built and installed, not one built on your machine: download it from the `release` run of the commit and publish it, as in steps 2 and 3 of the first version.

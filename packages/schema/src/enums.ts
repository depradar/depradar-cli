export enum Ecosystem {
  NPM = 'npm',
}

/** The package manager whose lockfile was scanned. Bun's text lockfile (bun.lock) counts as `bun`. */
export enum PackageManager {
  Npm = 'npm',
  Pnpm = 'pnpm',
  Yarn = 'yarn',
  Bun = 'bun',
}

/** What a graph node is. Says nothing about how it is depended on — see {@link RelationshipType}. */
export enum ComponentType {
  Package = 'package',
  Runtime = 'runtime',
  Toolchain = 'toolchain',
  Engine = 'engine',
}

/** How a parent depends on a child. Dev/optional/peer classification lives here, not on the node. */
export enum RelationshipType {
  Dependency = 'dependency',
  DevDependency = 'devDependency',
  BundledDependency = 'bundledDependency',
  OptionalDependency = 'optionalDependency',
  PeerDependency = 'peerDependency',
  Runtime = 'runtime',
}

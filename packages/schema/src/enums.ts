export enum Ecosystem {
  NPM = 'npm',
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

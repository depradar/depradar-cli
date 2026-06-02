export enum Ecosystem {
  NPM = 'npm',
}

export enum ComponentType {
  Package = 'package',
  Runtime = 'runtime',
  Toolchain = 'toolchain',
  Engine = 'engine',
}

export enum RelationshipType {
  Dependency = 'dependency',
  DevDependency = 'devDependency',
  BundledDependency = 'bundledDependency',
  OptionalDependency = 'optionalDependency',
  PeerDependency = 'peerDependency',
  Runtime = 'runtime',
}

export type DependencyGraph = {
  components: DependencyNode[];
  relationships: DependencyEdge[];
};

export type DependencyNode = {
  id: string;
  name: string;
  version: string;
  type: ComponentType;
};

export type DependencyEdge = {
  from: string;
  to: string;
  type: RelationshipType;
};

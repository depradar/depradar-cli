import { DependencyGraph } from '../types';

export interface LockFileParser {
  parse(content: string): DependencyGraph;
}

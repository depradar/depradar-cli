import { DependencyGraph } from '@depradar/schema';

export interface LockFileParser {
  parse(content: string): DependencyGraph;
}

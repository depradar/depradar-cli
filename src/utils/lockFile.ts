import { LogLevel, Print } from './print';
import fs from 'fs';
import path from 'path';
import YAML from 'yaml';

type PackageLockJson = {
  packages: Record<string, { version: string }>;
};

type PnpmLockJson = {
  packages: Record<string, {}>;
};

export default class LockFile {
  private lockFileContent: string | undefined;
  private lockFileType: string | undefined;
  private packageVersionMap: Map<string, string> = new Map();

  public get hasLockFile(): boolean {
    return !!this.lockFileContent;
  }

  constructor() {
    this.loadLockFile();
    this.parseLockFile();
  }

  private loadLockFile(): void {
    const lockFiles = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb'] as const;
    for (const lockFile of lockFiles) {
      if (fs.existsSync(lockFile)) {
        this.lockFileType = lockFile;
        this.lockFileContent = fs.readFileSync(path.resolve(lockFile), 'utf8');
        Print.log(`Lock file found: ${lockFile}`, LogLevel.verbose);
        return;
      }
    }
    Print.log('No lock file found', LogLevel.warn);
  }

  private parseLockFile(): void {
    if (!this.lockFileContent || !this.lockFileType) {
      return;
    }

    switch (this.lockFileType) {
      case 'package-lock.json': {
        const lockJson = JSON.parse(this.lockFileContent) as PackageLockJson;
        for (const [key, value] of Object.entries(lockJson.packages || {})) {
          if (value.version) {
            const packageName = key.replace(/^node_modules\//, '');
            this.packageVersionMap.set(packageName, value.version);
          }
        }
        break;
      }
      case 'pnpm-lock.yaml': {
        const lockJson = YAML.parse(this.lockFileContent) as PnpmLockJson;
        for (const key of Object.keys(lockJson.packages || {})) {
          // Extract package name and version from string like @hello/world@1.2.3
          const keyParts = key.split('@');
          const version = keyParts.pop();
          const packageName = keyParts.join('@');
          if (packageName && version) {
            this.packageVersionMap.set(packageName, version);
          }
        }
        break;
      }
      // TODO: Implement parsing for yarn.lock and bun.lockb
    }
  }

  public getInstalledVersion(packageName: string): string | undefined {
    const version = this.packageVersionMap.get(packageName);
    if (!version) {
      Print.log(`Could not find installed version for ${packageName} in ${this.lockFileType}`, LogLevel.warn);
    }
    return version;
  }
}

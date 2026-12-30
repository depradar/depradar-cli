import path from 'path';
import { tree } from '../src/libs/tree';
import { tempProject } from './tempProject';

describe('tree', () => {
  const originalCwd = process.cwd();
  let info: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    info = jest.spyOn(console, 'info').mockImplementation(() => {});
    error = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.chdir(originalCwd);
    jest.restoreAllMocks();
  });

  it('prints the tree', () => {
    process.chdir(path.join(__dirname, 'fixtures', 'lockfiles', 'basic', 'npm@10.9.4'));

    expect(tree()).toBe(true);
    expect(info).toHaveBeenCalled();
  });

  it('fails when there is no lock file', () => {
    process.chdir(tempProject());

    expect(tree()).toBe(false);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('No lock file found'));
  });
});

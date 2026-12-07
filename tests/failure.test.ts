import { escapeWorkflowCommandData, reportFailure, workflowCommand } from '../src/utils/failure';

describe('workflow commands', () => {
  it('escapes percent signs, carriage returns and newlines', () => {
    expect(escapeWorkflowCommandData('100% done\r\nnext line\nlast')).toBe('100%25 done%0D%0Anext line%0Alast');
  });

  it('escapes percent signs before the sequences that use them', () => {
    expect(escapeWorkflowCommandData('%0A')).toBe('%250A');
  });

  it('builds warning and error commands titled DepRadar', () => {
    expect(workflowCommand('warning', 'a\nb')).toBe('::warning title=DepRadar::a%0Ab');
    expect(workflowCommand('error', 'Upload failed: 50%')).toBe('::error title=DepRadar::Upload failed: 50%25');
  });
});

describe('reportFailure', () => {
  const original = process.env.GITHUB_ACTIONS;
  let stdout: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    error = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    if (original === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = original;
    jest.restoreAllMocks();
  });

  it('warns by default and errors when failing on error', () => {
    delete process.env.GITHUB_ACTIONS;

    reportFailure('first', false);
    reportFailure('second', true);

    expect(warn).toHaveBeenCalledWith('first');
    expect(error).toHaveBeenCalledWith('second');
    expect(stdout).not.toHaveBeenCalled();
  });

  it('prints details after the message but leaves them out of the annotation', () => {
    process.env.GITHUB_ACTIONS = 'true';

    reportFailure('Scan results failed validation', false, 'repository: too short');

    expect(warn.mock.calls).toEqual([['Scan results failed validation'], ['repository: too short']]);
    expect(stdout).toHaveBeenCalledTimes(1);
    expect(stdout).toHaveBeenCalledWith('::warning title=DepRadar::Scan results failed validation\n');
  });

  it.each(['false', '', undefined])('writes no annotation when GITHUB_ACTIONS is %p', (value) => {
    if (value === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = value;

    reportFailure('message', true);

    expect(stdout).not.toHaveBeenCalled();
  });
});

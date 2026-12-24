import { PassThrough, Writable } from 'stream';
import { askYesNo } from '../src/utils/askYesNo';

function terminal() {
  const input = new PassThrough();
  let written = '';
  const output = new Writable({
    write(chunk, _encoding, done) {
      written += chunk;
      done();
    },
  });
  const prompts = () => written.split('Send? ').length - 1;
  return { input, output, prompts };
}

describe('askYesNo', () => {
  it.each([
    ['y', true],
    ['YES', true],
    ['n', false],
    ['No', false],
  ])('takes %s as %s', async (reply, expected) => {
    const { input, output } = terminal();
    const answer = askYesNo('Send? ', { input, output });
    input.write(`${reply}\n`);

    expect(await answer).toBe(expected);
  });

  it('asks again when Enter is pressed or the answer is unclear, rather than assuming one', async () => {
    const { input, output, prompts } = terminal();
    const answer = askYesNo('Send? ', { input, output });
    input.write('\nmaybe\ny\n');

    expect(await answer).toBe(true);
    expect(prompts()).toBe(3);
  });

  it('takes the end of the input as no', async () => {
    const { input, output } = terminal();
    const answer = askYesNo('Send? ', { input, output });
    input.end('\n');

    expect(await answer).toBe(false);
  });

  it('takes no answer in time as no', async () => {
    const { input, output } = terminal();

    expect(await askYesNo('Send? ', { input, output, timeoutMs: 10 })).toBe(false);
  });
});

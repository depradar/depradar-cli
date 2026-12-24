import { createInterface } from 'readline';

interface AskOptions {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  /** How long to wait before taking no for an answer, so a terminal nobody is watching can't hold the scan. */
  timeoutMs?: number;
}

/**
 * Asks a question that has no default: anything but y or n asks again, so pressing Enter can't agree to something.
 * Ctrl+C, the end of the input and the timeout all count as no.
 */
export function askYesNo(
  question: string,
  { input = process.stdin, output = process.stdout, timeoutMs = 60_000 }: AskOptions = {},
): Promise<boolean> {
  return new Promise((resolve) => {
    const readline = createInterface({ input, output });
    let agreed = false;

    const timer = setTimeout(() => {
      output.write('\n');
      readline.close();
    }, timeoutMs);

    readline.on('line', (line) => {
      const answer = line.trim().toLowerCase();
      agreed = answer === 'y' || answer === 'yes';
      if (agreed || answer === 'n' || answer === 'no') {
        readline.close();
      } else {
        readline.prompt();
      }
    });
    readline.on('SIGINT', () => {
      output.write('\n');
      readline.close();
    });
    readline.on('close', () => {
      clearTimeout(timer);
      resolve(agreed);
    });

    readline.setPrompt(question);
    readline.prompt();
  });
}

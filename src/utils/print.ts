export enum LogLevel {
  silent = 0,
  error = 1,
  warn = 2,
  info = 3,
  verbose = 4,
}

export class Print {
  private static currentLogLevel: LogLevel = LogLevel.info;

  static setLogLevel(level: LogLevel) {
    this.currentLogLevel = level;
  }

  static log(message: string | object, loglevel: LogLevel = LogLevel.info) {
    // Before the message is built, because an upload in full is large
    if (loglevel > this.currentLogLevel) return;
    const text = typeof message === 'object' ? JSON.stringify(message, undefined, 2) : message;
    switch (loglevel) {
      case LogLevel.error:
        console.error(text);
        break;
      case LogLevel.warn:
        console.warn(text);
        break;
      case LogLevel.info:
        console.info(text);
        break;
      case LogLevel.verbose:
      default:
        console.log(text);
        break;
    }
  }
}

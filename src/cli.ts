#!/usr/bin/env node

import { program } from 'commander';
import { registerCommands } from '@/commands';
import { LogLevel, Print } from '@/utils/print';
import { version } from '../package.json';

program.name('depradar');
registerCommands(program);

program.version(version, '-v, --version');
program.option('--verbose', 'Enable verbose logging');

program.on('option:verbose', function () {
  Print.setLogLevel(LogLevel.verbose);
});

program.parse(process.argv);

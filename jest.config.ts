import type { Config } from 'jest';

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  verbose: true,
  collectCoverageFrom: ['src/**/*.ts'],
  testPathIgnorePatterns: ['<rootDir>/dist/'],
  // Fixture projects contain package.json files that must not be treated as modules.
  modulePathIgnorePatterns: ['<rootDir>/tests/fixtures/'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
};

export default config;

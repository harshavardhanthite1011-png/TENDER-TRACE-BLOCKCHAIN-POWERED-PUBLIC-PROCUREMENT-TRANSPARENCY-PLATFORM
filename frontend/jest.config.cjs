module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/test/**/*.test.ts'],
  verbose: true,
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: {
          module: 'commonjs',
          moduleResolution: 'node',
          resolveJsonModule: true,
          esModuleInterop: true,
        },
        diagnostics: {
          ignoreCodes: [151002],
        },
      },
    ],
  },
};

import oclif from 'eslint-config-oclif'

const config = [
  {ignores: ['src/documentator/templates_cache/']},
  ...oclif,
  {
    files: ['test/**/*.js'],
    // the tests use the test runner of Node.js instead of Mocha
    rules: {'mocha/no-global-tests': 'off', 'mocha/no-top-level-hooks': 'off'},
  },
]

export default config

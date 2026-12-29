import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {
  chmod,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {after, before, test} from 'node:test'
import {fileURLToPath, pathToFileURL} from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const {version} = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const fakePipefy = pathToFileURL(path.join(root, 'test/helpers/fake-pipefy.js')).href

let workDir
let logFile

before(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), 'pipefy-enhancer-'))
  logFile = path.join(workDir, 'requests.log')
})

after(() => rm(workDir, {force: true, recursive: true}))

/**
 * Run the real command line program against the fake Pipefy API.
 *
 * `replies` are the keys to type, each as soon as its prompt has been printed.
 */
async function run(args, {env = {}, replies = []} = {}) {
  await writeFile(logFile, '')
  const child = spawn(process.execPath, ['--import', fakePipefy, path.join(root, 'bin/run.js'), ...args], {
    cwd: workDir,
    env: {
      ...process.env, FAKE_PIPEFY_LOG: logFile, NO_COLOR: '1', ...env,
    },
    timeout: 60_000,
  })
  const pending = [...replies]
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', data => {
    stdout += data
    while (pending.length > 0 && stdout.includes(pending[0].prompt)) {
      child.stdin.write(pending.shift().keys)
    }
  })
  child.stderr.on('data', data => {
    stderr += data
  })
  const code = await new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  const log = await readFile(logFile, 'utf8')
  const requests = log.split('\n').filter(Boolean).map(line => JSON.parse(line))
  return {
    code, requests, stderr, stdout,
  }
}

test('prints its version with the version flag and plugin', async () => {
  for (const args of [['--version'], ['-v'], ['version']]) {
    // eslint-disable-next-line no-await-in-loop
    const {code, stderr, stdout} = await run(args)
    assert.equal(code, 0, stderr)
    assert.ok(stdout.startsWith(`pipefy-enhancer/${version} `), stdout)
  }
})

test('parses flags', async () => {
  const {code, stderr, stdout} = await run(['hello', '--name', 'Pipefy'])
  assert.equal(code, 0, stderr)
  assert.match(stdout, /^hello Pipefy from/v)
})

test('fails for unknown flags and commands', async () => {
  const flag = await run(['hello', '--unknown'])
  assert.notEqual(flag.code, 0)
  assert.match(flag.stderr, /Nonexistent flag: --unknown/v)

  const command = await run(['unknown'])
  assert.notEqual(command.code, 0)
  assert.match(command.stderr, /unknown not found/v)
})

test('shows a help page for every command', async () => {
  const {stdout: overview} = await run(['--help'])
  const files = await readdir(path.join(root, 'src/commands'))
  const commands = files.filter(file => file.endsWith('.js')).map(file => path.parse(file).name)
  assert.ok(commands.length > 10)

  await Promise.all(commands.map(async command => {
    assert.match(overview, new RegExp(`^ {2}${command} `, 'mv'))
    const {code, stderr, stdout} = await run(['help', command])
    assert.equal(code, 0, stderr)
    assert.match(stdout, new RegExp(String.raw`\$ pipefy-enhancer ${command}`, 'v'))
    // the token is an argument of all commands that access Pipefy
    if (command !== 'hello') assert.match(stdout, /ARGUMENTS\n\s+TOKEN /v)
  }))
})

test('requires the arguments of a command', async () => {
  const {code, requests, stderr} = await run(['generate-docs', 'secret'])
  assert.notEqual(code, 0)
  assert.match(stderr, /Missing 1 required arg/v)
  assert.deepEqual(requests, [])
})

test('previews assignees on all pages without writing', async () => {
  const {code, requests, stderr, stdout} = await run(['convert-assignee-field', 'secret', '7', 'owner'])
  assert.equal(code, 0, stderr)
  assert.match(stdout, /2 users and 2 cards/v)
  assert.equal(requests.length, 3)
  assert.ok(requests.every(({query}) => !query.includes('mutation')))
  assert.equal(requests[2].variables.after, 'next')
})

test('copies assignees once per user and writes only to the new connector', async () => {
  const {code, requests, stderr} = await run(['convert-assignee-field', 'secret', '7', 'owner', '--apply'])
  assert.equal(code, 0, stderr)
  const people = requests.filter(({query}) => query.includes('mutation Person'))
  assert.equal(people.length, 2)
  assert.equal(people[0].variables.input.fields_attributes[0].field_value, 'a@example.com')
  assert.deepEqual(people[1].variables.input.fields_attributes, [])
  const links = requests.filter(({query}) => query.includes('mutation Link'))
  assert.deepEqual(links.map(({variables: {input}}) => [input.card_id, input.field_id, input.new_value]), [
    ['a', 'link', ['Alice-id', 'Bob-id']],
    ['b', 'link', ['Bob-id']],
  ])
})

test('rejects an invalid source field before writing', async () => {
  const {code, requests} = await run(['convert-assignee-field', 'secret', '7', 'missing', '--apply'])
  assert.notEqual(code, 0)
  assert.equal(requests.length, 1)
})

test('rejects a duplicate assignee connector before writing', async () => {
  const {code, requests} = await run(['convert-assignee-field', 'secret', '8', 'owner', '--apply'])
  assert.notEqual(code, 0)
  assert.equal(requests.length, 1)
})

test('stops copying assignees when Pipefy rejects an update', async () => {
  const {code, requests, stderr} = await run(['convert-assignee-field', 'secret', '7', 'owner', '--apply'], {
    env: {FAKE_PIPEFY_FAIL_LINK: '1'},
  })
  assert.notEqual(code, 0)
  assert.match(stderr, /Could not link card a/v)
  assert.equal(requests.filter(({query}) => query.includes('mutation Link')).length, 1)
})

test('skips empty assignees without creating a table', async () => {
  const {code, requests, stderr} = await run(['convert-assignee-field', 'secret', '9', 'owner', '--apply'])
  assert.equal(code, 0, stderr)
  assert.ok(requests.every(({query}) => !query.includes('mutation')))
})

test('stops before writing on an incomplete page', async () => {
  const {code, requests} = await run(['convert-assignee-field', 'secret', '10', 'owner', '--apply'])
  assert.notEqual(code, 0)
  assert.ok(requests.every(({query}) => !query.includes('mutation')))
})

test('does not copy users to a public table', async () => {
  const {code, requests} = await run(['convert-assignee-field', 'secret', '7', 'owner', '--apply'], {
    env: {FAKE_PUBLIC: '1'},
  })
  assert.notEqual(code, 0)
  assert.match(requests.at(-1).query, /public: false/v)
})

test('keeps personal details out of GraphQL errors', async () => {
  const {code, stderr, stdout} = await run(['convert-assignee-field', 'secret', '7', 'owner', '--apply'], {
    env: {FAKE_REJECT_EMAIL: '1'},
  })
  assert.notEqual(code, 0)
  assert.match(stderr, /Pipefy rejected/v)
  assert.doesNotMatch(stderr + stdout, /a@example.com/v)
})

test('generates the translated documentation of a pipe', async () => {
  const {code, requests, stderr} = await run(['generate-docs', 'secret', '1', '7', '--filename', 'docs'])
  assert.equal(code, 0, stderr)
  assert.ok(requests.length > 0)
  assert.ok(requests.every(request => request.authorization === 'Bearer secret'))

  const html = await readFile(path.join(workDir, 'docs_7.html'), 'utf8')
  assert.match(html, /Pipefy Documentation of Pipe (?:'|&#0?39;)Test Pipe(?:'|&#0?39;)/v)
  assert.match(html, /Phase (?:'|&#0?39;)Start(?:'|&#0?39;)/v)
  assert.match(html, /This field has type (?:"|&quot;)short_text(?:"|&quot;)/v)
  assert.match(html, /This phase is a final phase\./v)
  assert.match(html, /<h3 id="mail-9">\s+Welcome/v)
})

test('edits an e-mail template with the editor and input prompts', {skip: process.platform === 'win32'}, async () => {
  const editor = path.join(workDir, 'editor.sh')
  await writeFile(editor, '#!/bin/sh\ncase "$1" in *edit-mail.html) ;; *) exit 1 ;; esac\nprintf " and goodbye" >> "$1"\n')
  await chmod(editor, 0o755)

  const {code, requests, stderr, stdout} = await run(
    ['edit-email-templates', 'secret', '1', '7', '--otherFields', 'subject'],
    {
      env: {EDITOR: editor, VISUAL: editor},
      replies: [
        {keys: '\n', prompt: 'What is the HTML content of the E-Mail?'},
        {keys: 'New subject\n', prompt: 'What is the subject of the E-Mail?'},
      ],
    },
  )
  assert.equal(code, 0, stderr + stdout)
  const update = requests.at(-1)
  assert.match(update.query, /mutation updateEmailTemplate/v)
  assert.equal(update.variables.body, '<p>Dear {{card.field42}}</p> and goodbye')
  assert.equal(update.variables.subject, 'New subject')
})

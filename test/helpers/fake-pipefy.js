// Replaces the Pipefy API: preload with `node --import` to answer the GraphQL
// requests of the commands with fixed data, without any network access.
import {appendFileSync} from 'node:fs'

const pipe = {
  id: '7',
  name: 'Test Pipe',
  phases: [
    {
      description: 'Where it starts',
      done: false,
      fieldConditions: [],
      fields: [{
        // eslint-disable-next-line camelcase
        description: '', help: '', id: 'full_name', internal_id: '42', label: 'Full name', type: 'short_text',
      }],
      id: '70',
      name: 'Start',
    },
    {
      description: '', done: true, fieldConditions: [], fields: [], id: '71', name: 'End',
    },
  ],
}

const emailTemplate = {
  body: '<p>Dear {{card.field42}}</p>',
  fromEmail: 'from@example.com',
  fromName: 'Sender',
  id: '9',
  locale: 'en',
  name: 'Welcome',
  subject: 'Hello',
  timeZone: 'UTC',
  toEmail: 'to@example.com',
}

function answer(query, variables) {
  if (query.includes('query Source')) {
    const fields = [{id: 'owner', label: 'Owner', type: 'assignee_select'}]
    if (variables.pipeId === '8') fields.push({id: 'link', label: 'Owner (database)', type: 'connector'})
    return {pipe: {organization: {id: '1'}, phases: [{fields, id: '70'}]}}
  }

  if (query.includes('query Assignments')) {
    const alice = {email: 'a@example.com', id: '1', name: 'Alice'}
    const bob = {email: null, id: '2', name: 'Bob'}
    const isSecond = Boolean(variables.after)
    const assignees = variables.pipeId === '9' ? [] : (isSecond ? [bob] : [alice, bob])
    return {
      allCards: {
        edges: [
          {node: {fields: [{assignees, field: {id: 'owner'}}], id: isSecond ? 'b' : 'a'}},
          {node: {fields: [], id: 'empty'}},
        ],
        pageInfo: {endCursor: variables.pipeId === '10' ? null : 'next', hasNextPage: !isSecond},
      },
    }
  }

  if (query.includes('mutation Users')) return {createTable: {table: {id: 'T', public: Boolean(process.env.FAKE_PUBLIC)}}}
  if (query.includes('mutation Email')) return {createTableField: {email: {id: 'email'}}}
  if (query.includes('mutation Person')) return {createTableRecord: {record: {id: variables.input.title + '-id'}}}
  if (query.includes('mutation Connector')) return {createPhaseField: {connector: {id: 'link'}}}
  if (query.includes('mutation Link')) return {updateCardField: {success: !process.env.FAKE_PIPEFY_FAIL_LINK}}
  if (query.includes('updateEmailTemplate')) return {updateEmailTemplate: {id: '9'}}
  if (query.includes('emailTemplates')) {
    return {emailTemplates: {edges: [{node: emailTemplate}], pageInfo: {hasNextPage: false}}}
  }

  if (query.includes('automations')) return {automations: []}
  if (query.includes('pipe(id')) return {pipe}
  throw new Error(`Unexpected query: ${query}`)
}

// eslint-disable-next-line unicorn/no-global-object-property-assignment
globalThis.fetch = async (url, options) => {
  const {query, variables} = JSON.parse(options.body)
  const authorization = new Headers(options.headers).get('Authorization')
  appendFileSync(process.env.FAKE_PIPEFY_LOG, JSON.stringify({
    authorization, query, url: String(url), variables,
  }) + '\n')
  if (query.includes('mutation Person') && process.env.FAKE_REJECT_EMAIL) {
    return Response.json({errors: [{message: 'Email could not be saved'}]})
  }

  return Response.json({data: answer(query, variables)})
}

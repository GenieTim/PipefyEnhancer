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

function answer(query) {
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
  return Response.json({data: answer(query)})
}

import {Args, Command, Flags} from '@oclif/core'
import {ClientError, gql, GraphQLClient} from 'graphql-request'

import asyncForEach from '../utils/async-foreach.js'

export default class ConvertAssigneeField extends Command {
  static args = {
    token: Args.string({description: 'Pipefy API token', required: true}),
    // eslint-disable-next-line perfectionist/sort-objects -- positional arguments follow the other commands
    pipeId: Args.string({description: 'Source pipe ID', required: true}),
    // eslint-disable-next-line perfectionist/sort-objects
    fieldId: Args.string({description: 'Assignee phase field ID', required: true}),
  }
  static description = 'Copy assignees into a private table and a connected phase field. Preview only unless --apply is given.'
  static flags = {
    apply: Flags.boolean({description: 'Create the table and connector and copy existing assignments'}),
  }

  async catch(error) {
    // GraphQL request errors include the variables, which may contain email addresses.
    if (error instanceof ClientError) this.error('Pipefy rejected the request. Check any objects already created.')
    return super.catch(error)
  }

  async run() {
    const {args, flags} = await this.parse(ConvertAssigneeField)
    const {fieldId, pipeId} = args
    const client = new GraphQLClient('https://api.pipefy.com/graphql', {
      headers: {Authorization: `Bearer ${args.token}`},
    })
    const {pipe} = await client.request(gql`
      query Source($pipeId: ID!) {
        pipe(id: $pipeId) { organization { id } phases { id fields { id type label } } }
      }
    `, {pipeId})
    const phase = pipe.phases.find(({fields}) => fields.some(field => field.id === fieldId))
    const source = phase?.fields.find(field => field.id === fieldId)
    if (source?.type !== 'assignee_select') this.error('Expected an assignee phase field.')
    const label = `${source.label} (database)`
    if (phase.fields.some(field => field.label === label)) this.error(`Field ${label} already exists.`)

    // Read all pages before creating anything. Include past assignees who
    // may no longer be listed as members of this pipe.
    const users = new Map()
    const assignments = []
    let after = null
    do {
      // eslint-disable-next-line no-await-in-loop
      const {allCards} = await client.request(gql`
        query Assignments($pipeId: ID!, $after: String) {
          allCards(pipeId: $pipeId, first: 50, after: $after) {
            pageInfo { hasNextPage endCursor }
            edges { node { id fields { field { id } assignees: assignee_values { id name email } } } }
          }
        }
      `, {after, pipeId})
      for (const {node} of allCards.edges) {
        const assignees = node.fields.find(item => item.field?.id === fieldId)?.assignees
        if (assignees?.length) {
          if (assignees.some(user => !user?.id)) this.error(`Missing assignee ID on card ${node.id}.`)
          for (const user of assignees) users.set(user.id, user)
          assignments.push({cardId: node.id, userIds: assignees.map(user => user.id)})
        }
      }

      const {endCursor, hasNextPage} = allCards.pageInfo
      if (hasNextPage && (!endCursor || endCursor === after)) this.error('Cannot read the next page of cards.')
      after = hasNextPage ? endCursor : null
    } while (after)

    this.log(`${users.size} users and ${assignments.length} cards for ${label}.`)
    if (!flags.apply || users.size === 0) return

    const {createTable: {table}} = await client.request(gql`
      mutation Users($org: ID!, $name: String!) {
        createTable(input: {organization_id: $org, name: $name, public: false}) { table { id public } }
      }
    `, {name: `${pipeId} - ${label}`, org: pipe.organization.id})
    if (table.public !== false) this.error(`Cannot confirm that table ${table.id} is private.`)
    this.log(`Created private table ${table.id}.`)
    const {createTableField: {email}} = await client.request(gql`
      mutation Email($table: ID!) {
        createTableField(input: {table_id: $table, label: "Email", type: "email"}) { email: table_field { id } }
      }
    `, {table: table.id})
    const records = new Map()
    await asyncForEach(users.values().toArray(), async user => {
      const {createTableRecord: {record}} = await client.request(gql`
        mutation Person($input: CreateTableRecordInput!) {
          createTableRecord(input: $input) { record: table_record { id } }
        }
      `, {
        input: {
          // eslint-disable-next-line camelcase -- GraphQL input keys
          fields_attributes: user.email ? [{field_id: email.id, field_value: user.email}] : [],
          // eslint-disable-next-line camelcase
          table_id: table.id,
          title: user.name || user.id,
        },
      })
      records.set(user.id, record.id)
    })

    const {createPhaseField: {connector}} = await client.request(gql`
      mutation Connector($phase: ID!, $label: String!, $table: ID!) {
        createPhaseField(input: {
          phase_id: $phase, label: $label, type: "connector", connectedRepoId: $table,
          canConnectExisting: true, canConnectMultiples: true, canCreateNewConnected: false
        }) { connector: phase_field { id } }
      }
    `, {label, phase: phase.id, table: table.id})
    this.log(`Created connector ${connector.id}.`)
    await asyncForEach(assignments, async ({cardId, userIds}) => {
      const {updateCardField} = await client.request(gql`
        mutation Link($input: UpdateCardFieldInput!) {
          updateCardField(input: $input) { success }
        }
      `, {
        // eslint-disable-next-line camelcase -- GraphQL input keys
        input: {card_id: cardId, field_id: connector.id, new_value: userIds.map(id => records.get(id))},
      })
      if (!updateCardField.success) this.error(`Could not link card ${cardId}.`)
    })
  }
}

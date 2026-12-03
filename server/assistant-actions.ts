import { z } from 'zod';
import type { Express } from 'express';
import { user, fail } from './security.js';
import { query, transaction, type Query } from './db.js';
import { lockMatch, blocked, notify, uuid } from './matches.js';
const invitation = z.object({ match: uuid, players: z.array(uuid).min(1).max(10) }).strict();
const challenge = z.object({ match: uuid, team: uuid, opponent: uuid }).strict();
export const actionNames = ['prepareInvitations', 'proposeTeamChallenge'] as const;
export const actionDeclarations = [
  {
    name: 'prepareInvitations',
    description:
      'Prepare invitations to discoverable players by their supplied UUIDs. Requires organiser confirmation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        match: { type: 'STRING' },
        players: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: ['match', 'players'],
    },
  },
  {
    name: 'proposeTeamChallenge',
    description:
      'Prepare a direct challenge using game and team IDs. Requires captain confirmation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        match: { type: 'STRING' },
        team: { type: 'STRING' },
        opponent: { type: 'STRING' },
      },
      required: ['match', 'team', 'opponent'],
    },
  },
];
async function validate(q: Query, name: string, input: unknown, uid: string) {
  if (name === 'prepareInvitations') {
    const args = invitation.parse(input),
      m = await lockMatch(q, args.match);
    if (
      m.host_id !== uid ||
      m.moderated ||
      m.status !== 'recruiting' ||
      +new Date(m.starts) <= Date.now()
    )
      fail(403, 'You must organise an open game.');
    const players = [];
    for (const id of new Set(args.players)) {
      const [p] = await q(
        "SELECT id,name FROM users WHERE id=$1 AND id<>$2 AND NOT suspended AND profile->>'discoverable'='true'",
        [id, uid],
      );
      if (!p || (await blocked(q, id, m.id))) fail(403, 'A selected player is unavailable.');
      players.push(p);
    }
    return {
      text: 'Invite ' + players.map((p) => p.name).join(', ') + ' to ' + m.title + '?',
      action: { name, args },
    };
  }
  const args = challenge.parse(input),
    m = await lockMatch(q, args.match);
  const teams = await q(
    "SELECT id,name,captain FROM groups WHERE id IN ($1,$2) AND kind='team' AND activity_id=$3",
    [args.team, args.opponent, m.activity_id],
  );
  if (
    teams.length !== 2 ||
    teams.find((g) => g.id === args.team)?.captain !== uid ||
    m.host_id !== uid ||
    m.status !== 'recruiting' ||
    m.visibility !== 'public' ||
    m.moderated ||
    +new Date(m.starts) <= Date.now()
  )
    fail(403, 'Select a game and team you organise, and an eligible opponent.');
  return {
    text: 'Challenge ' + teams.find((g) => g.id === args.opponent)?.name + ' to ' + m.title + '?',
    action: { name, args },
  };
}
export async function prepareAction(name: string, args: unknown, uid: string) {
  return transaction((q) => validate(q, name, args, uid));
}
export function actionRoutes(app: Express) {
  app.post('/api/assistant/execute', async (r, res) => {
    const uid = user(r).id,
      d = z
        .object({ message: z.coerce.number().int().positive(), approved: z.literal(true) })
        .parse(r.body);
    res.json(
      await transaction(async (q) => {
        const [entry] = await q(
          "SELECT payload FROM assistant_history WHERE id=$1 AND user_id=$2 AND role='assistant' FOR UPDATE",
          [d.message, uid],
        );
        const action = entry?.payload?.action;
        if (!action || !actionNames.includes(action.name))
          fail(403, 'Select your own pending assistant action.');
        if (entry.payload.applied) return entry.payload.applied;
        await validate(q, action.name, action.args, uid);
        if (action.name === 'prepareInvitations') {
          const d = invitation.parse(action.args);
          for (const id of new Set(d.players)) {
            const sent = await q(
              "INSERT INTO participants(match_id,user_id,status) VALUES($1,$2,'invited') ON CONFLICT DO NOTHING RETURNING user_id",
              [d.match, id],
            );
            if (sent.length)
              await notify(q, id, 'You have a new game invitation.', '/matches/' + d.match);
          }
        } else {
          const d = challenge.parse(action.args);
          await q('INSERT INTO challenges(source,match_id,directed_to) VALUES($1,$2,$3)', [
            d.team,
            d.match,
            d.opponent,
          ]);
          const [opp] = await q('SELECT captain FROM groups WHERE id=$1', [d.opponent]);
          if (opp.captain)
            await notify(q, opp.captain, 'Your team received a direct challenge.', '/challenges');
        }
        const applied = { ok: true };
        await q('UPDATE assistant_history SET payload=payload||$2::jsonb WHERE id=$1', [
          d.message,
          JSON.stringify({ applied }),
        ]);
        return applied;
      }),
    );
  });
}

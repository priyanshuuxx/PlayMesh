import type { Express } from 'express';
import { z } from 'zod';
import { declarations, toolNames, runTool } from './assistant-tools.js';
import {
  actionDeclarations,
  actionNames,
  actionRoutes,
  prepareAction,
} from './assistant-actions.js';
import { activate } from './making.js';
import { query, transaction } from './db.js';
import { user, fail } from './security.js';
import { discover, coords, uuid, reserve } from './matches.js';
export function assistantRoutes(app: Express) {
  actionRoutes(app);
  app.get('/api/assistant', async (r, res) =>
    res.json({
      enabled: Boolean(process.env.GEMINI_API_KEY),
      history: (
        await query(
          'SELECT id,role,payload FROM assistant_history WHERE user_id=$1 ORDER BY id DESC LIMIT 30',
          [user(r).id],
        )
      ).reverse(),
    }),
  );
  app.post('/api/assistant', async (r, res) => {
    const uid = user(r).id,
      d = z.object({ ...coords, text: z.string().trim().min(2).max(1500) }).parse(r.body);
    if (!process.env.GEMINI_API_KEY)
      fail(503, 'Configure GEMINI_API_KEY locally to enable PlayMesh Assistant.');
    const activities = await query('SELECT name FROM activities ORDER BY name');
    const endpoint =
      'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite') +
      ':generateContent';
    const history = (
      await query(
        'SELECT role,payload FROM assistant_history WHERE user_id=$1 ORDER BY id DESC LIMIT 8',
        [uid],
      )
    )
      .reverse()
      .map((h) => ({
        role: h.role === 'user' ? 'user' : 'model',
        parts: [{ text: JSON.stringify(h.payload).slice(0, 3500) }],
      }));
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': process.env.GEMINI_API_KEY!,
      },
      signal: AbortSignal.timeout(18000),
      body: JSON.stringify({
        systemInstruction: {
          parts: [
            {
              text:
                'Select exactly one registered tool. A proposed action needs user approval. Current UTC time ' +
                new Date().toISOString() +
                '. Exact supported sports: ' +
                activities.map((a) => a.name).join(', '),
            },
          ],
        },
        contents: [...history, { role: 'user', parts: [{ text: d.text }] }],
        tools: [{ functionDeclarations: [...declarations, ...actionDeclarations] }],
        toolConfig: {
          functionCallingConfig: {
            mode: 'ANY',
            allowedFunctionNames: [...toolNames, ...actionNames],
          },
        },
      }),
    }).catch(() => fail(503, 'Assistant is temporarily unavailable.'));
    if (!response.ok) fail(503, 'Gemini is unavailable. Use Explore to find a game.');
    const fn = (await response.json()).candidates?.[0]?.content?.parts?.[0]?.functionCall;
    if (![...toolNames, ...actionNames].includes(fn?.name))
      fail(502, 'The assistant could not interpret this request.');
    const payload = {
      tool: fn.name,
      ...(actionNames.includes(fn.name)
        ? await prepareAction(fn.name, fn.args, uid)
        : await runTool(fn.name, fn.args, uid, { lat: d.lat, lng: d.lng })),
    };
    await query(
      "INSERT INTO assistant_history(user_id,role,payload) VALUES($1,'user',$2),($1,'assistant',$3)",
      [uid, JSON.stringify({ text: d.text }), JSON.stringify(payload)],
    );
    res.json(payload);
  });
  app.post('/api/assistant/activate', async (r, res) => {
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
        if (!entry?.payload.proposal) fail(403, 'Select your own proposal first.');
        if (entry.payload.applied) return entry.payload.applied;
        const applied = await activate(q, uid, entry.payload.proposal);
        await q('UPDATE assistant_history SET payload=payload||$2::jsonb WHERE id=$1', [
          d.message,
          JSON.stringify({ applied }),
        ]);
        return applied;
      }),
    );
  });
  app.post('/api/assistant/approve', async (r, res) => {
    const uid = user(r).id,
      d = z
        .object({
          message: z.coerce.number().int().positive(),
          match: uuid,
          approved: z.literal(true),
        })
        .parse(r.body);
    const [entry] = await query(
      "SELECT payload FROM assistant_history WHERE id=$1 AND user_id=$2 AND role='assistant'",
      [d.message, uid],
    );
    if (!entry?.payload.matches?.some((m: { id: string }) => m.id === d.match))
      fail(403, 'Approval must refer to your own search result.');
    res.json(await reserve(d.match, uid, false));
  });
}

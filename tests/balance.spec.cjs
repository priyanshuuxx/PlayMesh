const { balance } = require('../dist-server/balancing.js');
test('balances size and spreads equal-skilled specialist roles deterministically', () => {
  const players = [
    { id: 'a', position: 'goalkeeper', skill: 'Advanced' },
    { id: 'b', position: 'goalkeeper', skill: 'Advanced' },
    { id: 'c', position: 'midfielder', skill: 'Beginner' },
    { id: 'd', position: 'midfielder', skill: 'Beginner' },
  ];
  const sides = balance(players);
  expect(sides.map((s) => s.length)).toEqual([2, 2]);
  for (const side of sides) expect(new Set(side.map((p) => p.position)).size).toBe(2);
  expect(balance([...players].reverse())).toEqual(sides);
});

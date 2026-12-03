type Player = { id?: string; skill?: string; position?: string; [key: string]: unknown };
const ratings: Record<string, number> = { Advanced: 3, Intermediate: 2, Beginner: 1 };
export function balance<T extends Player>(players: T[]): T[][] {
  const teams: T[][] = [[], []],
    totals = [0, 0],
    roles = [new Map<string, number>(), new Map<string, number>()];
  const limits = [Math.ceil(players.length / 2), Math.floor(players.length / 2)];
  const strength = (p: T) => ratings[p.skill ?? ''] ?? 2;
  const sorted = [...players].sort(
    (a, b) => strength(b) - strength(a) || String(a.id).localeCompare(String(b.id)),
  );
  for (const player of sorted) {
    const role = (player.position || '').trim().toLowerCase();
    const cost = (side: number) =>
      teams[side].length >= limits[side]
        ? Infinity
        : totals[side] + (role ? (roles[side].get(role) || 0) * 1.5 : 0);
    const side = cost(0) <= cost(1) ? 0 : 1;
    teams[side].push(player);
    totals[side] += strength(player);
    roles[side].set(role, (roles[side].get(role) || 0) + 1);
  }
  return teams;
}

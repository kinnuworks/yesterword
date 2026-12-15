// Every morning, set a fresh puzzle for each real team that has new updates since its last puzzle.
import type { Config } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { newPuzzle } from "./api.mts";

export default async () => {
  const { sql } = getDatabase();
  const teams = await sql`
    SELECT t.slug FROM teams t
    WHERE NOT t.is_demo
      AND (SELECT count(*) FROM lines l WHERE l.team_id = t.id AND NOT l.is_sample
           AND l.created_at > COALESCE((SELECT max(p.created_at) FROM puzzles p WHERE p.team_id = t.id), 'epoch')) >= 3
    ORDER BY t.id DESC LIMIT 30`;
  const done: string[] = [];
  for (const { slug } of teams) {
    try {
      await newPuzzle(slug as string, { isTest: false, who: "scheduled" });
      done.push(slug as string);
    } catch (e) {
      console.error("morning puzzle failed", slug, (e as Error).message);
    }
  }
  console.log(`morning: set ${done.length} of ${teams.length} team puzzles`);
};

export const config: Config = { schedule: "0 6 * * *" };

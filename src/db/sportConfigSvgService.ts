import { db } from "./ttaDatabase";

/** Playground and shot-map SVG markup of a sport configuration. */
export interface SportConfigSvgs {
  playground: string | null;
  shotMap: string | null;
}

export const EMPTY_SPORT_CONFIG_SVGS: Readonly<SportConfigSvgs> = {
  playground: null,
  shotMap: null,
};

/**
 * Loads the playground and shot-map SVGs of a tournament's sport configuration
 * from IndexedDB. Missing tournament or configuration records yield `null` SVGs.
 */
export const loadTournamentSportConfigSvgs = async (
  tournamentId: string | null | undefined,
): Promise<SportConfigSvgs> => {
  if (!tournamentId) return { ...EMPTY_SPORT_CONFIG_SVGS };

  const tournament = await db.tournaments.get(tournamentId);
  if (!tournament?.configurationId) return { ...EMPTY_SPORT_CONFIG_SVGS };

  const config = await db.sportconfigurations.get(tournament.configurationId);
  return {
    playground: config?.playground ?? null,
    shotMap: config?.shotMap ?? null,
  };
};

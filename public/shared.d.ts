// Types for shared.js, which the Worker imports.
export interface Game {
  id: string; n: number; start: string; target: string; emoji: string;
  fact: string; targetFact: string; startId: string; targetId: string; max: number;
}
export const MAX_JUMPS: number;
export const GAMES: Game[];
export function slug(s: string): string;
export function tid(name: string): string;
export function gameById(id: string): Game | null;

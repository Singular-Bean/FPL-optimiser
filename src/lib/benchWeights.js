/**
 * Bench-activation weights used when valuing squad roles by ownership.
 *
 * These come from the developer's historical analysis of past FPL seasons
 * (see boringFPL.py): how often each bench position's player was actually
 * subbed on. The starting XI is worth 100% of a player's ownership; bench
 * players contribute their ownership scaled by these probabilities.
 *
 * Kept as constants rather than recomputed from binomial distributions —
 * the underlying played-percentage inputs are not available in the app.
 */
export const BENCH_WEIGHTS = {
  starter: 1.0,
  sub1: 0.6955,
  sub2: 0.311,
  sub3: 0.0925,
  subGk: 0.0459,
}

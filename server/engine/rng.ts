/** A source of numbers in [0, 1), like Math.random. */
export type Rng = () => number;

/**
 * mulberry32: a small, well-known seedable generator. It exists so tests of the
 * simulator are repeatable; production uses Math.random. The constants and shifts are
 * the published algorithm, not tuned here.
 */
export function mulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    // >>> 0 makes the result an unsigned 32-bit integer; dividing by 2^32 scales it to [0, 1).
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

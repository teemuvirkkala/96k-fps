// The search of tools/fit.mjs: change a recipe a little, keep what scores better,
// repeat. It knows nothing about materials or sounds.

// Numbers from a seed (mulberry32), the same on every machine.
export function randomFrom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = state + 0x6d2b79f5 | 0;
    let t = Math.imul(state ^ state >>> 15, state | 1);
    t = t + Math.imul(t ^ t >>> 7, t | 61) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 2 ** 32;
  };
  const below = n => Math.floor(next() * n);
  return {
    next, below,
    pick: list => list[below(list.length)],
    // 1 to `most` steps up or down, small ones as often as large ones.
    steps: most => (next() < .5 ? -1 : 1) * Math.max(1, Math.round(Math.max(1, most) ** next())),
  };
}

// problem: {start, change(recipe, random), compile(recipe), measure(compiled)}
//   compile   the recipe's bytes, or an error if it is not a valid one
//   measure   {difference, cost}, both to be made small
// Stops after `steps` changes or once `seconds` have passed. Only a better recipe
// replaces the best one: with the few thousand steps there is time for, accepting
// worse ones on the way ended further from the target. A search cut short is the
// beginning of a longer one with the same seed.
export function search(problem, {seed, steps = Infinity, seconds = Infinity}) {
  const random = randomFrom(seed), end = performance.now() + seconds * 1000;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const rate = (recipe, compiled) => {
    const {difference, cost} = problem.measure(compiled);
    if (!Number.isFinite(difference + cost)) throw new Error('the score is not a number');
    return {recipe, compiled, difference, cost, score: difference + cost};
  };
  const first = rate(problem.start, problem.compile(problem.start));
  let best = first, step = 0, invalid = 0;
  for (; step < steps && performance.now() < end; step++) {
    const recipe = problem.change(best.recipe, random);
    let compiled;
    try {
      compiled = problem.compile(recipe);
    } catch {
      invalid++; // Never reaches the generator.
      continue;
    }
    if (same(compiled, best.compiled)) continue;
    const tried = rate(recipe, compiled);
    if (tried.score < best.score) best = tried;
  }
  return {recipe: best.recipe, difference: best.difference, score: best.score, from: first.difference, steps: step, invalid};
}

// The sound effects (assets/sounds), which have no preview.
export const soundRecipes = {kind: 'sounds', describe: async () => (await import('../../describe-sounds.mjs')).describeSounds(),
  compiler: {name: 'sounds', reads: ['sounds'], cargo: false, run: async args => (await import('../../check/sounds.mjs')).checkSounds(args)}};

// The page's size limit.
export const BUDGET = 96 * 1024;
// The core page's own limit (#339): its first measured size plus 1,024 bytes.
export const CORE_BUDGET = 34407;
// The minimal page's (#361): its first measured size plus 512 bytes. The goal is under 10 KiB.
export const MINIMAL_BUDGET = 3837;
// The walkable page's (#380): its first measured size plus 512 bytes. The goal is under 20 KiB.
export const WALKABLE_BUDGET = 8118;

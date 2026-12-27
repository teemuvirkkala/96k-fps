// The page's size limit, and when to switch to the context-mixing packer (ADR-0062).
export const BUDGET = 96 * 1024;
// The core page's own limit (#339): its first measured size plus 1,024 bytes.
export const CORE_BUDGET = 34407;
// The minimal page's (#361): its first measured size plus 512 bytes. The goal is under 10 KiB.
export const MINIMAL_BUDGET = 3837;
// The walkable page's (#380): its first measured size plus 512 bytes. The goal is under 20 KiB.
export const WALKABLE_BUDGET = 8118;
export const PACKER_SHARE = .9;

// A notice once the page reaches the share, otherwise null. It never fails the build.
export function packerNotice(bytes, budget = BUDGET) {
  if (bytes < budget * PACKER_SHARE) return null;
  return `The page uses ${(100 * bytes / budget).toFixed(1)}% of its budget (notice from ${100 * PACKER_SHARE}%). ` +
    'Time to switch to the context-mixing packer: follow tools/cm/README.md (ADR-0062).';
}

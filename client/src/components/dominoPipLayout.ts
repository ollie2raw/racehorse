// client/src/components/dominoPipLayout.ts
// Pip positions for every domino face. Cells are on a 3 by 3 grid of the half
// (the centre of cell n sits at (n + 0.5) / 3 of the half); the pure geometry
// lives here so a test can measure it without rendering.

export type PipCell = readonly [row: number, col: number];

export const PIP_LAYOUTS: Readonly<Record<number, readonly PipCell[]>> = {
  0: [],
  1: [[1, 1]],
  2: [
    [0, 0],
    [2, 2],
  ],
  3: [
    [0, 0],
    [1, 1],
    [2, 2],
  ],
  4: [
    [0, 0],
    [0, 2],
    [2, 0],
    [2, 2],
  ],
  5: [
    [0, 0],
    [0, 2],
    [1, 1],
    [2, 0],
    [2, 2],
  ],
  // Columns on the inner thirds (cell 0.5 and 1.5 = 1/3 and 2/3 of the half) so row and
  // column spacing are equal and every pip has the same nearest-neighbour gap.
  6: [
    [0, 0.5],
    [0, 1.5],
    [1, 0.5],
    [1, 1.5],
    [2, 0.5],
    [2, 1.5],
  ],
};

/** Pip diameter in px for a half of `size` px (6 px floor). */
export function pipDiameter(size: number): number {
  return Math.max(6, size / 4.2);
}

/** Pip top-left offsets inside a half of `size` px. */
export function pipOffsets(value: number, size: number): { left: number; top: number }[] {
  const cell = size / 3;
  const d = pipDiameter(size);
  return (PIP_LAYOUTS[value] ?? []).map(([row, col]) => ({
    left: col * cell + cell / 2 - d / 2,
    top: row * cell + cell / 2 - d / 2,
  }));
}

// Layout of the notes list grid, worked out from the window size alone so the
// very first frame already has its final shape (nothing waits for onLayout).

export const GRID_MAX_WIDTH = 1200;

export type NotesGridLayout = {
    /** Columns the window has room for (they set the card width). */
    columnCount: number;
    /** Columns actually drawn: fewer on a wide screen holding only a few notes. */
    usedColumns: number;
    /** Width of the drawn grid, centred in the screen like the search bar. */
    width: number;
};

export const notesGridLayout = ({
    windowWidth,
    horizontalChrome,
    fontScale,
    noteCount,
}: {
    windowWidth: number;
    /** Safe-area insets plus the screen's side padding, both sides together. */
    horizontalChrome: number;
    fontScale: number;
    noteCount: number;
}): NotesGridLayout => {
    // Large text gets room: one column on a phone, one fewer on a tablet
    // (UX review 2026-11-20, P2-16: two squeezed columns at 200%).
    const largeText = fontScale >= 1.3;
    const columnCount = Math.max(1, (windowWidth >= 1100 ? 4 : windowWidth >= 700 ? 3 : 2) - (largeText ? 1 : 0));
    const fullWidth = Math.max(0, Math.min(GRID_MAX_WIDTH, windowWidth - horizontalChrome));
    // A tablet showing two notes in a four-column grid left them in the left
    // half under a centred search bar. With fewer notes than columns only the
    // filled columns are drawn (same card width) and the group is centred.
    // Phones (two columns or fewer) keep their columns as before.
    const usedColumns = columnCount > 2
        ? Math.min(columnCount, Math.max(1, noteCount))
        : columnCount;
    const width = (fullWidth / columnCount) * usedColumns;
    return { columnCount, usedColumns, width };
};

/**
 * Android's sw600dp tablet line. Width in dp comes from pixels / density as a
 * float, so an exactly-600dp screen can arrive as 599.99997 and fail a plain
 * `>= 600`: compare with half a dp of slack.
 */
export const TABLET_MIN_SIDE_DP = 600;

export const isTabletWindow = (width: number, height: number): boolean =>
    Math.min(width, height) >= TABLET_MIN_SIDE_DP - 0.5;

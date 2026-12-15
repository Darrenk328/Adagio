/**
 * How Home offers the activities. Two designs were built so Darren can pick
 * (docs/overnight/2.0-move/ALTERNATIVES.md):
 *
 * - tiles: every activity as a large tile, Walk first. You choose.
 * - today: one suggestion ("A walk today?") with one big button, and the
 *   other activities as a smaller row underneath.
 *
 * The branches alt/2.0-move/home/tiles and alt/2.0-move/home/today differ
 * only in this line.
 */
export type HomeLayout = 'tiles' | 'today';

export const HOME_LAYOUT: HomeLayout = 'today';

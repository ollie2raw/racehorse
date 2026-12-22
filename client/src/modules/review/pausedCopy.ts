/** What the review card says while the server holds review back to protect live play (a server-wide load check, not the viewer's own game); it continues by itself. Its own file so a card can import the text without pulling in the poll client. */
/** What the card says once a pause has outlasted its bound; the card then offers Try again. */
export const ANALYSIS_BUSY_TEXT = 'Analysis is busy, try again in a few minutes';

export const PAUSED_FOR_LIVE_PLAY_TEXT = 'Waiting for a quieter moment: your review continues by itself';

/**
 * The route list the build prerenders.
 *
 * Extracted from prerender.mjs for the same reason prerenderNav.mjs was: the
 * script writes files at import time, so nothing about it could be asserted
 * without running a build. The list drives the prerendered shells, the
 * sitemap, and the crawl nav, so it is worth being able to test.
 */

const homeImage = '/homeOG.png';

/**
 * Alt text for every social card, written from the words printed on the card (scripts/generate-og-images.mjs), so it
 * says what the image says and claims nothing else. The Puzzle Rush line is the owner-ruled headline.
 */
export const IMAGE_ALT = {
  '/homeOG.png': 'Racehorse Dominoes. Daily dominoes, built for strategy.',
  '/dailyfritznew.png': 'Daily Fritz. One set. Everyone plays it. Best of three vs Fritz.',
  '/dailypuzzleHOMEBG.png': 'Puzzle Rush. 15 puzzles. Two minutes. Beat the clock.',
  '/og-play-vs-fritz.png': 'Play vs Fritz. Take a seat. Beat Fritz.',
  '/og-ghost-mode.png': 'Ghost Mode. Race a ghost of a real player.',
  '/og-multiplayer.png': 'Multiplayer. Play real people. Race to 60.',
  '/og-learn.png': 'Learn. Learn to read the board.',
  '/og-journey.png': 'Journey. Climb the trail. Beat Fritz.',
  '/og-tournament.png': 'Tournaments. Compete in live tournaments.',
};

export const PRERENDER_ROUTES = [
  {
    path: '/',
    title: 'Racehorse Dominoes | Daily Strategy Game',
    description: 'Play Racehorse Dominoes with daily strategy challenges, competitive modes, guided learning, and Fritz.',
    heading: 'Daily dominoes, built for strategy.',
    body: 'Play today’s Daily Fritz set, play Puzzle Rush, learn the game, or compete online.',
    image: homeImage,
  },
  {
    path: '/daily-fritz',
    title: 'Daily Fritz | Racehorse Dominoes',
    description: 'Play one shared best-of-three Racehorse Dominoes set against Fritz each day and compare your result.',
    heading: 'Daily Fritz',
    body: 'One daily best-of-three set against Fritz. The same deals for every player.',
    image: '/dailyfritznew.png',
  },
  {
    path: '/solo',
    title: 'Single Player | Racehorse Dominoes',
    description: 'Practice Racehorse Dominoes against Fritz, sharpen your decisions, and build your game.',
    heading: 'Single Player',
    body: 'Choose a solo mode and sharpen your Racehorse Dominoes strategy.',
    image: '/og-play-vs-fritz.png',
  },
  {
    path: '/journey',
    title: 'Journey | Racehorse Dominoes',
    description: 'Progress through structured Racehorse Dominoes challenges designed to build stronger strategic play.',
    heading: 'Racehorse Journey',
    body: 'Progress through focused challenges and build a stronger game.',
    image: '/og-journey.png',
  },
  {
    path: '/puzzle-rush',
    output: 'puzzle-rush.html',
    title: 'Puzzle Rush | Racehorse Dominoes',
    description: 'Solve Racehorse Dominoes puzzles against the clock and see how your run ranks.',
    heading: 'Puzzle Rush',
    body: 'A timed run of Racehorse Dominoes puzzles. Beat the clock and climb the board.',
    image: '/dailypuzzleHOMEBG.png',
  },
  {
    path: '/learn',
    title: 'Learn Racehorse Dominoes',
    description: 'Learn Racehorse Dominoes through guided play, practical lessons, and focused position drills.',
    heading: 'Learn Racehorse Dominoes',
    body: 'Build your game with guided lessons, match coaching, and position drills.',
    image: '/og-learn.png',
  },
  {
    path: '/tournament',
    title: 'Tournaments | Racehorse Dominoes',
    description: 'Create or join a Racehorse Dominoes tournament and compete through a full round-robin table.',
    heading: 'Racehorse Tournaments',
    body: 'Create or join a tournament and compete through the full table.',
    image: '/og-tournament.png',
  },
  {
    path: '/multiplayer',
    title: 'Multiplayer | Racehorse Dominoes',
    description: 'Play competitive Racehorse Dominoes online against other players.',
    heading: 'Racehorse Multiplayer',
    body: 'Find an opponent and play competitive Racehorse Dominoes online.',
    image: '/og-multiplayer.png',
  },
  {
    path: '/multiplayer/private',
    output: 'multiplayer-private.html',
    title: 'Private Match | Racehorse Dominoes',
    description: 'Create or join a private Racehorse Dominoes room and play with friends.',
    heading: 'Private Racehorse Match',
    body: 'Create a private room or join a friend with a room code.',
    image: '/og-multiplayer.png',
  },
  {
    path: '/solo/fritz',
    output: 'solo-fritz.html',
    title: 'Play vs Fritz | Racehorse Dominoes',
    description: 'Choose a Fritz difficulty and play a strategic solo Racehorse Dominoes match.',
    heading: 'Play vs Fritz',
    body: 'Choose your Fritz difficulty and deal size, then start a solo match.',
    image: '/og-play-vs-fritz.png',
  },
  {
    path: '/solo/ghost',
    output: 'solo-ghost.html',
    title: 'Ghost Mode | Racehorse Dominoes',
    description: 'Challenge a Racehorse Dominoes ghost modeled on another player’s decisions.',
    heading: 'Ghost Mode',
    body: 'Choose a player ghost and test your strategy against their style.',
    image: '/og-ghost-mode.png',
  },
  {
    path: '/social',
    title: 'Social | Racehorse Dominoes',
    description: 'Follow Racehorse Dominoes players, see recent activity, and explore the global rankings.',
    heading: 'Racehorse Social',
    body: 'Follow players, see recent activity, and explore the competitive community.',
    image: homeImage,
  },
  {
    path: '/players',
    output: 'players.html',
    title: 'Player Profile | Racehorse Dominoes',
    description: 'View a Racehorse Dominoes player profile, rating, record, and recent competitive activity.',
    heading: 'Racehorse Player Profile',
    body: 'View player ratings, records, and recent competitive activity.',
    image: homeImage,
  },
  {
    path: '/daily-fritz/leaderboard',
    output: 'daily-fritz-leaderboard.html',
    title: 'Daily Fritz Leaderboard | Racehorse Dominoes',
    description: 'Compare today’s Daily Fritz results with Racehorse Dominoes players around the world.',
    heading: 'Daily Fritz Leaderboard',
    body: 'See how today’s shared Daily Fritz set played out across the field.',
    image: '/dailyfritznew.png',
  },
  {
    path: '/learn/how-to-play',
    output: 'learn-how-to-play.html',
    title: 'How to Play Racehorse Dominoes',
    description: 'Learn the rules, scoring, and core strategy of Racehorse Dominoes.',
    heading: 'How to Play Racehorse Dominoes',
    body: 'Learn Racehorse scoring, turns, draws, and the decisions that shape each hand.',
    image: '/og-learn.png',
  },
  {
    path: '/tournament/detail',
    output: 'tournament-detail.html',
    title: 'Tournament | Racehorse Dominoes',
    description: 'View a Racehorse Dominoes tournament table, players, and match schedule.',
    heading: 'Racehorse Tournament',
    body: 'View the tournament table, players, and match schedule.',
    image: '/og-tournament.png',
  },
  {
    path: '/tournament/result',
    output: 'tournament-result.html',
    title: 'Tournament Result | Racehorse Dominoes',
    description: 'View the result of a Racehorse Dominoes tournament match.',
    heading: 'Tournament Match Result',
    body: 'Review the completed tournament match result.',
    image: '/og-tournament.png',
  },
  {
    path: '/settings',
    output: 'settings.html',
    title: 'Settings | Racehorse Dominoes',
    description: 'Manage your Racehorse Dominoes account, sign-in details, and game preferences.',
    heading: 'Settings',
    body: 'Manage your account and game preferences.',
    image: homeImage,
  },
  {
    path: '/privacy',
    output: 'privacy.html',
    title: 'Privacy Policy | Racehorse Dominoes',
    description: 'What Racehorse Dominoes collects, why, which service providers help run it, and how to delete your account.',
    heading: 'Privacy Policy',
    body: 'What Racehorse Dominoes collects, why, and how to delete your account.',
    image: homeImage,
  },
  {
    path: '/terms',
    output: 'terms.html',
    title: 'Terms of Use | Racehorse Dominoes',
    description: 'The rules for using Racehorse Dominoes: accounts, usernames, fair play, conduct and account deletion.',
    heading: 'Terms of Use',
    body: 'The rules for using Racehorse Dominoes on the website and in the iOS app.',
    image: homeImage,
  },
  {
    path: '/support',
    output: 'support.html',
    title: 'Support | Racehorse Dominoes',
    description: 'Help with your Racehorse Dominoes account, password resets, multiplayer, reporting and blocking, and how to contact us.',
    heading: 'Support',
    body: 'Account help, multiplayer troubleshooting, reporting and blocking, and how to reach us.',
    image: homeImage,
  },
  {
    // One noindex shell for the signed-in pages (stats, friends, games, rating history) and the internal tools; vercel.json
    // rewrites each of them here so they stop inheriting the home page's title and canonical.
    path: '/account',
    output: 'account.html',
    title: 'Racehorse Dominoes',
    description: 'Racehorse Dominoes account pages: your stats, friends, games and rating history.',
    heading: 'Racehorse Dominoes',
    body: 'Sign in to see your stats, friends, games and rating history.',
    image: homeImage,
  },
];

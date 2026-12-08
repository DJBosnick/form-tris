export const config = {
  port: Number(process.env.PORT) || 3000,
  appUrl: process.env.APP_URL || 'http://localhost:5173',
  sessionSecret: process.env.SESSION_SECRET,
  formbarApiUrl: process.env.FORMBAR_API_URL,
  formbarClientUrl: process.env.FORMBAR_CLIENT_URL,

  // the http api docs say new endpoints live under /api (/api/v1 is the old one)
  apiPrefix: '/api',

  roundCost: 30, // normal and 40L, per round
  multiplayerCost: 30, // the fee to create or join a multiplayer lobby as a player. leaderboard discounts apply to it too
  discounts: [25, 15, 10], // percent off for 1st, 2nd and 3rd place
  customPrice: { picture: 250, rank: 250 }, // what it costs to send in a custom picture or rank for approval
  boardSize: 10, // rows shown on each leaderboard
  maxLobbies: 100, // multiplayer lobbies at once
  maxSpectators: 32, // per lobby, they don't count toward the player limit
  poolId: 80,
  ownerId: 91,
  adminIds: [91],
};

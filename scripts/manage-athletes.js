require('dotenv').config({ path: `.env.${process.env.NODE_ENV || 'development'}` });

const { initDatabase, addAthlete, getAllAthletes, updateAthleteProfile } = require('../services/database');
const { stravaId, profilePictureUrl } = require('../utils/stravaHelpers');
const { STRAVA_API_BASE_URL, stravaFetchForAthlete } = require('../services/strava');

const command = process.argv[2];

async function seed() {
  const refreshToken = process.env.STRAVA_REFRESH_TOKEN;
  if (!refreshToken) throw new Error('STRAVA_REFRESH_TOKEN not found in env');

  // Exchange refresh token for a valid access token
  const tokenRes = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.STRAVA_CLIENT_ID,
      client_secret: process.env.STRAVA_CLIENT_SECRET,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  });

  if (!tokenRes.ok) {
    const err = await tokenRes.text();
    throw new Error(`Token refresh failed: ${tokenRes.status} - ${err}`);
  }

  const tokenData = await tokenRes.json();

  // Fetch athlete profile
  const athleteRes = await fetch(`${STRAVA_API_BASE_URL}/athlete`, {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });

  if (!athleteRes.ok) {
    const err = await athleteRes.text();
    throw new Error(`Failed to fetch athlete: ${athleteRes.status} - ${err}`);
  }

  const athlete = await athleteRes.json();

  addAthlete({
    strava_athlete_id: stravaId(athlete),
    access_token: tokenData.access_token,
    refresh_token: tokenData.refresh_token,
    token_expires_at: tokenData.expires_at,
    athlete_name: `${athlete.firstname} ${athlete.lastname}`,
    profile_picture: profilePictureUrl(athlete),
  });

  console.log(`Added athlete: ${athlete.firstname} ${athlete.lastname} (Strava ID: ${stravaId(athlete)})`);
}

function authLink() {
  const clientId = process.env.STRAVA_CLIENT_ID;
  if (!clientId) throw new Error('STRAVA_CLIENT_ID not found in env');

  const url = `https://www.strava.com/oauth/authorize?client_id=${clientId}&redirect_uri=http://localhost&response_type=code&scope=activity:read_all`;
  console.log('Send this URL to the athlete:\n');
  console.log(url);
  console.log('\nOnce they authorize, they\'ll be redirected to a URL containing ?code=... - ask them to copy that code and send it to you');
}

async function add(code) {
  if (!code) throw new Error('Usage: node scripts/manage-athletes.js add --code <oauth_code>');

  const tokenRes = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.STRAVA_CLIENT_ID,
      client_secret: process.env.STRAVA_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code,
    }),
  });

  if (!tokenRes.ok) {
    const err = await tokenRes.text();
    throw new Error(`Token exchange failed: ${tokenRes.status} - ${err}`);
  }

  const tokenData = await tokenRes.json();
  const athlete = tokenData.athlete;

  addAthlete({
    strava_athlete_id: stravaId(athlete),
    access_token: tokenData.access_token,
    refresh_token: tokenData.refresh_token,
    token_expires_at: tokenData.expires_at,
    athlete_name: `${athlete.firstname} ${athlete.lastname}`,
    profile_picture: profilePictureUrl(athlete),
  });

  console.log(`Added athlete: ${athlete.firstname} ${athlete.lastname} (Strava ID: ${stravaId(athlete)})`);
}

function list() {

  const athletes = getAllAthletes();
  if (athletes.length === 0) {
    console.log('No athletes in database.');
    return;
  }
  for (const a of athletes) {
    const expiry = new Date(a.token_expires_at * 1000).toLocaleString();
    console.log(`- ${a.athlete_name} | Strava ID: ${a.strava_athlete_id} | Token expires: ${expiry}`);
  }
}

// Re-fetch every athlete's name and profile picture from Strava.
// Picture URLs stop working when an athlete changes their photo.
async function refreshProfiles() {
  for (const a of getAllAthletes()) {
    try {
      const profile = await stravaFetchForAthlete(a.strava_athlete_id, 'athlete');
      const picture = profilePictureUrl(profile);
      updateAthleteProfile(a.strava_athlete_id, `${profile.firstname} ${profile.lastname}`, picture);
      const changed = picture !== a.profile_picture ? ' (picture updated)' : '';
      console.log(`Refreshed ${profile.firstname} ${profile.lastname}${changed}: ${picture || 'no photo'}`);
    } catch (err) {
      console.error(`Failed to refresh ${a.athlete_name} (${a.strava_athlete_id}): ${err.message}`);
    }
  }
}

initDatabase();

if (command === 'seed') {
  seed().catch(err => { console.error(err.message); process.exit(1); });
} else if (command === 'list') {
  list();
} else if (command === 'auth-link') {
  authLink();
} else if (command === 'refresh-profiles') {
  refreshProfiles().catch(err => { console.error(err.message); process.exit(1); });
} else if (command === 'add') {
  const codeIndex = process.argv.indexOf('--code');
  const code = codeIndex !== -1 ? process.argv[codeIndex + 1] : null;
  add(code).catch(err => {console.error(err.message); process.exit(1); });
} else {
  console.log('Usage: node scripts/manage-athletes.js <seed|list|auth-link|refresh-profiles|add --code <oauth_code>>');
}
const API_BASE = 'https://api.themoviedb.org/3';

exports.handler = async (event) => {
  // Extract the TMDb path from the request
  // e.g. /.netlify/functions/tmdb/movie/popular OR /api/tmdb/movie/popular
  const tmdbPath = event.path
    .replace(/^\/?\.netlify\/functions\/tmdb\/?/, '')
    .replace(/^\/?api\/tmdb\/?/, '');

  if (!tmdbPath) {
    return {
      statusCode: 400,
      body: JSON.stringify({ error: 'No TMDb path provided' }),
    };
  }

  // Build the TMDb URL
  const url = new URL(`${API_BASE}/${tmdbPath}`);

  // Forward all query parameters from the original request
  const params = event.queryStringParameters || {};
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  // Inject the secret API key server-side
  url.searchParams.set('api_key', process.env.TMDB_API_KEY);

  try {
    const response = await fetch(url.toString());
    const data = await response.json();

    return {
      statusCode: response.status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 's-maxage=300, stale-while-revalidate=60',
      },
      body: JSON.stringify(data),
    };
  } catch (error) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: 'Failed to fetch from TMDb' }),
    };
  }
};

// GET /api/search?q=falcon&page=2: the same set search as the /search page
// (src/lib/search.ts), as JSON, for the Top 4 picker on /me.
//
//   → { "results": [ { setNum, name, year, imgUrl } ], "total": 36, "page": 1, "pageCount": 2 }
//
// Public, like /search, and read-only. The picker only searches when you
// press Search (not on every key press), so it reads no more than /search.
import type { APIRoute } from 'astro';
import { cleanPage, cleanQuery, searchSets } from '../../lib/search';

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
	const query = cleanQuery(url.searchParams.get('q'));
	const page = cleanPage(url.searchParams.get('page'));
	const search = query ? await searchSets(query, {}, page) : { results: [], total: 0, page, pageCount: 1 };
	return Response.json(
		{ results: search.results, total: search.total, page: search.page, pageCount: search.pageCount },
		// The same search gives the same answer for everyone: browsers may reuse it for 5 minutes.
		{ headers: { 'Cache-Control': 'public, max-age=300' } },
	);
};

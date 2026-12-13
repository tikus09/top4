// GET /api/search?q=falcon&theme=158&from=1999&to=2010&page=2: the same set
// search as the /search page (src/lib/search.ts), as JSON, for the Top 4
// picker on /me. Words, theme (with its sub-themes) and years are all
// optional, like on /search; with none of them, nothing is read.
//
//   → { "results": [ { setNum, name, year, imgUrl } ], "total": 36, "capped": false,
//       "page": 1, "pageCount": 2, "unknownTheme": false }
//
// Public, like /search, and read-only. The picker only searches when you
// press Search (not on every key press), so it reads no more than /search.
import type { APIRoute } from 'astro';
import { cleanFilters, cleanPage, cleanQuery, hasFilters, searchSets } from '../../lib/search';
import { getThemeTree } from '../../lib/themes';

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
	const query = cleanQuery(url.searchParams.get('q'));
	const page = cleanPage(url.searchParams.get('page'));
	const { filters, unknownTheme } = cleanFilters(url.searchParams, await getThemeTree());
	const search =
		query || hasFilters(filters)
			? await searchSets(query, filters, page)
			: { results: [], total: 0, capped: false, page, pageCount: 1 };
	return Response.json(
		{
			results: search.results,
			total: search.total,
			// Years alone: only the newest 1,000 are counted and shown ("1,000+").
			capped: search.capped,
			page: search.page,
			pageCount: search.pageCount,
			unknownTheme,
		},
		// The same search gives the same answer for everyone: browsers may reuse it for 5 minutes.
		{ headers: { 'Cache-Control': 'public, max-age=300' } },
	);
};

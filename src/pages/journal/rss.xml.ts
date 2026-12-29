import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { published } from '../../lib/content';
import { site } from '../../data/copy';

export async function GET(context: APIContext) {
  const posts = (await published('blog')).sort((a, b) => +b.data.date - +a.data.date);
  return rss({
    title: `${site.name}, journal`,
    description: site.description,
    site: context.site ?? 'http://localhost:4321',
    items: posts.map((p) => ({
      title: p.data.title,
      pubDate: p.data.date,
      description: p.data.description,
      link: `/journal/${p.id}/`,
      categories: p.data.tags,
    })),
  });
}

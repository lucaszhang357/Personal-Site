import { getCollection, type CollectionKey } from 'astro:content';

/** Drafts show in dev and are excluded from production builds. */
export const showDrafts = import.meta.env.DEV || import.meta.env['PUBLIC_SHOW_DRAFTS'] === 'true';

type WithDraft = { data: { draft?: boolean } };

export async function published<C extends CollectionKey>(name: C) {
  const all = await getCollection(name);
  return all.filter((e) => showDrafts || !(e as WithDraft).data.draft);
}

export const yardsToMetres = (yd: number) => yd * 0.9144;

export const fmtMonth = (d: Date) =>
  d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export const fmtDate = (d: Date) =>
  d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// Files starting with "_" are templates and are never loaded.
const target = z.object({ x: z.number(), d: z.number() });

const projects = defineCollection({
  loader: glob({ pattern: '**/[^_]*.{md,mdx}', base: './src/content/projects' }),
  schema: z.object({
    title: z.string(),
    summary: z.string(),
    status: z.enum(['idea', 'building', 'live']),
    date: z.coerce.date(),
    tags: z.array(z.string()).default([]),
    links: z.record(z.string(), z.url()).default({}),
    cover: z.string().optional(),
    target,
    draft: z.boolean().default(false),
  }),
});

const experience = defineCollection({
  loader: glob({ pattern: '**/[^_]*.{md,mdx}', base: './src/content/experience' }),
  schema: z.object({
    title: z.string(),
    org: z.string(),
    role: z.string(),
    start: z.string(),
    end: z.string().optional(),
    bullets: z.array(z.string()).default([]),
    result: z.string().optional(),
    circled: z.boolean().default(false),
    draft: z.boolean().default(false),
  }),
});

const songs = defineCollection({
  loader: glob({ pattern: '**/[^_]*.{yaml,yml}', base: './src/content/songs' }),
  schema: z.object({
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month must be YYYY-MM'),
    title: z.string(),
    artist: z.string(),
    why: z.string(),
    spotifyUrl: z.url().optional(),
    appleUrl: z.url().optional(),
    cover: z.string().optional(),
  }),
});

const markers = defineCollection({
  loader: glob({ pattern: '**/[^_]*.{yaml,yml}', base: './src/content/markers' }),
  schema: z.object({
    title: z.string(),
    story: z.string(),
    photo: z.string().optional(),
    coin: z.string(),
    position: target,
    draft: z.boolean().default(false),
  }),
});

const blog = defineCollection({
  loader: glob({ pattern: '**/[^_]*.{md,mdx}', base: './src/content/blog' }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    description: z.string(),
    tags: z.array(z.string()).default([]),
    draft: z.boolean().default(false),
  }),
});

export const collections = { projects, experience, songs, markers, blog };

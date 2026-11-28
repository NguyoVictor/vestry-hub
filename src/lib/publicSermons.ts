// Shape returned by public.public_sermons / public.public_sermon (20261128100000):
// published sermons only; `excerpt` is the first 10 sentences.
export interface PublicSermonPreview {
  id: string;
  title: string;
  sermon_date: string | null;
  speaker: string | null;
  series: string | null;
  scripture_reference: string | null;
  thumbnail_url: string | null;
  excerpt: string | null;
}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>
export interface Article {
  title: string
  html: string
  byline?: string
  siteName?: string
  publishedDate?: string
  excerpt?: string
  url?: string
  headings: string[]
  images: string[]
}
export interface ArticleInput {
  title: string
  content: string
  format?: 'markdown' | 'html'
  author?: string
  source?: string
  sourceUrl?: string
}
export interface Design {
  bytes: Uint8Array
  filename: string
  title?: string
  notes?: string
}
export interface ImageAsset {
  bytes: Uint8Array
  filename: string
  mimeType: string
}
export interface ImageOptions {
  fetch?: Fetcher
}
export interface EpubOptions extends ImageOptions {
  title?: string
  subtitle?: string
  issueLabel?: string
  /** Selects a numbered daily edition with the first article as the lead. */
  issueNumber?: number
  date?: Date
}

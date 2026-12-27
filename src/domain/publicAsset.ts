/** Resolve a file in /public against Vite's configured base path (root locally, /we-journal/ on GitHub Pages). */
export function publicAsset(path: string) {
  return import.meta.env.BASE_URL + path.replace(/^\/+/, '')
}

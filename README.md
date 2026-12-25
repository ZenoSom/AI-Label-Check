# AI Label Check

Inspect **JPG**, **PNG**, and **WebP** images locally in the browser for **C2PA Content Credentials** and **IPTC/XMP** AI metadata, and optionally download a metadata-stripped copy without re-encoding image pixels.

Built by **Somnath Singh** · IITJ · [somnath.online](https://somnath.online)

## Features

- Drag-and-drop or file picker upload (JPG, PNG, WebP — max 10 MB, verified by magic bytes)
- Local, read-only inspection via [`@contentauth/c2pa-web`](https://www.npmjs.com/package/@contentauth/c2pa-web) (offline WebAssembly), [`exifr`](https://www.npmjs.com/package/exifr), and a lightweight JPEG/PNG/WebP XMP/IPTC/text parser
- Reports AI markers found (`Yes`/`No`), generating or editing tool, C2PA status, Digital Source Type, and edit history
- Tailored social platform labeling outlook (Instagram/Facebook/Threads, TikTok, YouTube, LinkedIn, X)
- Lossless container-level metadata removal and download (preserves image pixels and optionally ICC color profiles), with automatic re-check
- Strictly client-side: no uploads, no cookies, no browser storage, and a strict CSP blocking outbound requests
- Note: no marker does not prove an image is real, and removing metadata does not remove invisible pixel watermarks

## Local Development

```bash
npm install
npm run dev      # development server
npm test         # unit tests (Node test runner)
npm run build    # typecheck + production bundle (dist/, sourcemaps disabled)
npm run preview  # preview dist/ locally
```

## Deploy to Vercel

1. Import this repository in Vercel.
2. Vercel auto-detects `vercel.json` (`npm run build` → `dist/`) with CSP, security headers, and WASM caching preconfigured.
3. No environment variables or server functions are needed.

## License

MIT © 2026 [Somnath Singh](https://somnath.online) — see [LICENSE](LICENSE).

# HAND.VISION — Real-Time Hand Portal

Interactive real-time WebGL2 + MediaPipe hand-tracking studio with 4 modes: **4-Pt Box**, **Dr. Strange**, **Rasengan**, and **Finger Gun**.

## Local Development

```bash
npm install
npm run dev
```

## Production Build

```bash
npm run build
npm run preview
```

## Deploy to Vercel

This project includes [`vercel.json`](./vercel.json) preconfigured for Vite (`dist` output directory, SPA rewrite, asset caching, and `Permissions-Policy` allowing same-origin camera access over HTTPS).

### Option 1: Vercel CLI

```bash
npx vercel
# For production deployment:
npx vercel --prod
```

### Option 2: Git Integration (GitHub / GitLab / Bitbucket)

1. Push this repository to your Git provider.
2. Open [vercel.com/new](https://vercel.com/new) and import the repository.
3. Vercel automatically detects Vite and `vercel.json` — click **Deploy** (no environment variables required).

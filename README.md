# MixPreparation

A local-first batch audio preparation workstation for browser and desktop.

## Try the web app

After GitHub Pages is enabled and the deployment workflow succeeds, open:

https://ittou-composer.github.io/MixPreparation/

The site is built and deployed automatically whenever changes are pushed to `main`.

One-time setup: open **Settings → Pages** in this repository and set **Build and deployment → Source** to **GitHub Actions**. Then open the **Actions** tab and wait for **Deploy MixPreparation to GitHub Pages** to finish.

## Platforms

- **Browser:** Vite + React. Audio files are decoded and processed locally in the browser; no upload service is used.
- **Desktop:** Electron shell loading the same web application and shared processing code.

## Run locally

```bash
npm install
npm run dev
```

## Run as desktop app

```bash
npm install
npm run desktop
```

## Build

```bash
npm run build
npm run desktop:build
```

Desktop packaging targets are configured for Windows (NSIS), macOS (DMG), and Linux (AppImage).

## Current prototype

The current UI establishes the TapeLeader-inspired workstation layout: batch track list, measured dBFS and peak readings, normalization gain calculation, peak guard, waveform panel, A/B audition controls, and WAV/ZIP export.

The audio engine is an early prototype, not yet a standards-certified metering implementation. In particular:

- The current 300 ms block RMS/gate is an approximation, not a validated IEC 60268-17 VU meter with full ballistics.
- The current 4× cubic inter-sample estimator is a preview estimate, not a standards-validated true-peak polyphase FIR meter.
- The optional lookahead limiter, TPDF dither, precise waveform seek, and full A/B transport behavior still need implementation and verification.
- Browser codec support depends on the browser/OS. WAV is the recommended interchange format during early testing.

## Target processing specification

- VU calibration default: -18 dBFS = 0 VU.
- Loudness modes: gated active VU, VU Max, and Integrated RMS; the track list displays measured level in dBFS.
- Channel-power averaging so mono and dual-mono stems compare consistently.
- 4× oversampled true-peak ceiling, default -6.0 dBTP.
- Linear gain backoff as the default peak guard; optional 5 ms lookahead limiter.
- WAV export: 24-bit PCM default, 16-bit PCM, or 32-bit IEEE float; optional TPDF dither.

## Development notes

Keep the browser and desktop builds on the same React application and audio engine. Do not fork DSP logic between platforms.

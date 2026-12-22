# Baseline

A private, offline-first photo comparison studio designed for comparing progress photos stored in **Apple Files**—without uploading images anywhere or placing them in your Camera Roll.

## Privacy Architecture

- **Zero uploads, zero servers:** Hosted statically on GitHub Pages. GitHub Pages only serves the empty HTML/CSS/JS application shell and cannot receive uploads.
- **Outbound network blocked:** Enforces `Content-Security-Policy: connect-src 'none'` with zero third-party scripts, fonts, or analytics.
- **100% offline capable:** Caches the application shell via a Service Worker so it works in **Airplane Mode**.
- **On-device storage or ephemeral mode:**
  - **On-Device Vault (default):** Photos, landmarks, and saved comparisons are stored strictly inside your device's private browser storage (IndexedDB)—isolated from your Photos / Camera Roll.
  - **Session Only:** Compare photos in temporary memory with nothing written to disk.
- **Privacy Shield:** Instant one-tap blur (`B` key) plus automatic blur when switching apps or tabs.

## Features

- **3-Point Landmark Auto-Align:** Mark **Head**, **Shoulder**, and **Waist** once per photo—Baseline uses exact 2D Procrustes alignment to automatically match scale, horizontal/vertical framing, and phone tilt across any pair without distorting waist/width changes.
- **Saved Comparisons & Local PNG Export:** Bookmark named comparisons (preserving exact alignment, view mode, slider/overlay settings, and notes) inside your on-device vault, or render a crisp side-by-side PNG locally straight to Apple Files.
- **Automatic Timeline:** Extracts original capture dates from iPhone `.heic`, `.jpg`, `.png`, and `.webp` EXIF metadata (with filename and file-date fallbacks).
- **Quick Interval Jumps:** One-tap `Start → Now`, `1 Wk`, `2 Wk`, `1 Mo`, `3 Mo`, and `6 Mo` comparisons with elapsed time and optional weight delta.
- **Four Comparison Views:**
  - **Side-by-Side** (with quick steppers & swap)
  - **Swipe Slider** (vertical or horizontal split)
  - **Onion-Skin Overlay** (opacity slider, Hold-for-A peek, and Auto-Blink)
  - **Journey Strip** (monthly or weekly milestone progression grid)
- **Precision Framing & Guides:** Per-photo zoom, pan, pinch, and tilt saved locally, plus synced draggable Shoulder/Waist reference lines.
- **Pose Tagging & Local Backup:** Filter by Front / Side / Back, log optional weight/waist/notes, and export or restore a full local `.json` backup (photos, landmarks, and saved comparisons) straight to Apple Files.

## Installing on iPhone / iPad

1. Open your GitHub Pages URL in **Safari**.
2. Tap the **Share** button → **Add to Home Screen**.
3. Open **Baseline** from your Home Screen and tap **Choose Photos from Files**.
4. *(Optional)* Switch on **Airplane Mode** to verify everything runs completely offline.

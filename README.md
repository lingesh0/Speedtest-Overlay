# SpeedTest Overlay (Chrome Extension)

Lightweight Manifest V3 popup that measures ping, download, and upload using browser-native networking. Results are stored locally with a simple history graph.

## Features
- One-click Run Test in the popup (no content scripts).
- Measures ping (median RTT), download (streamed fetch), upload (POST payload).
- Live progress indicator and realtime download speed estimate while streaming.
- History persisted in `chrome.storage.local` (keeps last 30 runs).
- Canvas line graph of download speeds.
- Clear History button and last-run timestamp.

## How it works
- **Ping**: 5 small GET requests to a cache-busted Cloudflare asset; measures RTT via `performance.now()` and uses the median.
- **Download**: Streams `https://speed.cloudflare.com/__down?bytes=20000000` with a `ReadableStream`, tracking bytes and time to compute Mbps.
- **Upload**: Generates a 1 MB random `Uint8Array` and POSTs to `https://httpbin.org/post`; duration converts to Mbps.
- **Storage**: Each run `{ ping, download, upload, ts }` saved to `chrome.storage.local`, truncated to 30 records.
- **Graph**: Canvas plots download Mbps over the stored history; X=index, Y=Mbps scaled to the max value.

## Endpoints chosen
- Cloudflare speed endpoints are CORS-friendly for download tests.
- A small Cloudflare asset (`/favicon.ico`) is used for ping probes.
- `https://httpbin.org/post` accepts generic POST bodies and is CORS-enabled for simple testing.

## Install (load unpacked)
1. Go to `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `speedtest-overlay` folder.
3. Pin the extension icon, then click it to open the popup and run tests.

## Notes
- Requires network access to the listed endpoints; corporate proxies may affect results.
- Results are indicative, not a full RFC-compliant throughput benchmark.

<p align="center">
  <img src="./pic/icon.png" width="128" alt="EmbyX Logo">
</p>

# 📱 EmbyX - Short Video & Photo Frame

🇨🇳 [中文说明](./README_zh.md)

A sleek, zero-build web player built for Emby, Jellyfin, FygoOS 🔥, and OpenList. Brings that addictive TikTok swipe feel to your private library—and turns any spare tablet into a slick digital photo frame. 🎉

[![GitHub Release](https://img.shields.io/github/v/release/juneix/embyx?style=flat-square&logo=github&color=52B54B)](https://github.com/juneix/embyx/releases)
[![GitHub Stars](https://img.shields.io/github/stars/juneix/embyx?style=flat-square&logo=github&color=52B54B)](https://github.com/juneix/embyx/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/juneix/embyx?style=flat-square&logo=github&color=52B54B)](https://github.com/juneix/embyx/forks)
[![Docker Pulls](https://img.shields.io/docker/pulls/juneix/embyx?style=flat-square&logo=docker&color=2496ED)](https://hub.docker.com/r/juneix/embyx)
[![License: MIT](https://img.shields.io/badge/License-MIT-gray?style=flat-square)](./LICENSE)
[![Code Size](https://img.shields.io/github/languages/code-size/juneix/embyx?style=flat-square&color=gray)](https://github.com/juneix/embyx)

![EmbyX-1](pic/embyx-1.webp)

![EmbyX-2](pic/embyx-2.webp)

![EmbyX-3](pic/frame-1.webp)

![EmbyX-4](pic/frame-2.webp)

## ✨ What's Inside

- **Endless Scroll**: TikTok-style vertical feed—smooth, immersive, zero clutter
- **Direct Play**: Up to 8K AV1 on Android, no transcoding needed
- **Grid View**: Clean poster wall with pagination and quick shuffle
- **Play Modes**: Loop all / single, shuffle, and bedtime sleep timer
- **Library Sync**: Syncs libraries, playlists, and favorites with Emby
- **Drama & Albums**: Browse by folder tree—binge series or flip through photo sets
- **Photo Frame**: 4 custom themes with clock and EXIF overlay
- **Cast to TV**: AirPlay, Chromecast, and DLNA ready
- **Auto-Transcode**: Smooth streaming on older gear or cellular data
- **Couch Friendly**: Full keyboard & remote support for PC and TV
- **PWA Ready**: Pin it to your home screen like a native app
- **Privacy First**: Everything stays local—100% self-hosted vibes

## 📊 Standard vs. Player One

Core video and photo playback are free forever. **Player One** unlocks preview goodies and helps keep the project rolling:

| Feature | Standard | Player One |
| :--- | :--- | :--- |
| **Core Playback** | Videos, photos, STRM | Same |
| **Frame Themes** | Plain crossfade | 4 custom themes + clock & EXIF |
| **Cast to TV** | AirPlay / Chromecast | Adds DLNA & themed frame casting |
| **Quality** | Direct Play only | Transcoding presets for older gear |
| **Servers** | 1 server | Up to 3 servers, quick switch |
| **Creator Hub** | — | Tap the avatar to jump right into their collection |
| **Folder Mode** | — | Dramas A→Z, albums Z→A |


## 🚀 Get Started

Fire it up right in your browser—no setup headaches:
- 🌐 **Main Site** - [embyx.5nav.eu.org](https://embyx.5nav.eu.org)
- ⚡ **Mirror Site** - [embyx.5nav.pp.ua](https://embyx.5nav.pp.ua)

Want full control? **Self-host** it on your own box.

> [!NOTE]
> EmbyX is open-source, and core playback stays free forever. Polishing it took a ton of time and token burn, so preview features require **Player One** sponsorship.
>
> Forks are welcome for learning and tinkering—just give credit and please don't strip the unlock check if you publish a modded build.

📚 Full Guide: [GitHub Wiki](https://github.com/juneix/EmbyX/wiki)

## 📢 Spread the Word

If EmbyX made your media setup way more fun, toss it a GitHub ⭐️ or tell a friend! Word of mouth means a ton to an indie dev.

> Digging it? [Buy me a coffee!](#❤️-support--community)


## 🔮 Playback Performance

| Device | HEVC Decode | AV1 Decode |
|:---:|:---:|:---:|
| Apple | A9 (2015) / M1 | A17 Pro (2023) / M3 |
| Android | Budget Phones (2016) | Budget Phones (2024) |
| PC | Intel 6-8th Gen iGPU | Intel 11th Gen+ iGPU |

---

## ⌨️ Shortcuts Guide

| Key | Action |
|:---:|---|
| `W / S / ↑ / ↓` | Prev / Next Video |
| `A / D / ← / → / Double Click Side` | Rewind / Forward 15s |
| `Space / Click OK` | Pause / Play |
| `T` | Cast to TV |
| `Y` | Actor Works |
| `U / Double Click OK` | Favorite Video |
| `H` | Add to Playlist |
| `J` | Toggle Aspect Ratio |
| `M` | Toggle Mute |
| `E / Tab 1` | Toggle View |
| `R / Tab 2` | Sequential / Random |
| `G / Tab 3` | Select Library |
| `I / Tab 4` | Profile |
| `F / Top Right` | Toggle Fullscreen |
| `V / Title Area` | Media Info |

---

## 📁 Directory Structure

```
embyx/
├── zh/               # Chinese Version
├── en/               # English Version
├── pic/              # Screenshots & assets
├── docker/           # Docker configs
├── README.md         # English README
└── README_zh.md      # Chinese README
```

---

## 🚀 Deployment

### Option 1: Static Hosting (Recommended)

Drop everything inside `en/` into your web server (Nginx, Apache, etc.) and you're good to go.

### Option 2: Docker

Don't feel like messing with a web server? Spin up Docker. GHCR is best for updates; NAS folks can use Docker Hub.

#### Docker CLI:
```bash
docker run -d \
  --name embyx \
  --network host \
  -e APP_LANG=en \
  -e APP_PORT=8090 \
  ghcr.io/juneix/embyx
```

#### Docker Compose:
```yaml
services:
  embyx:
    image: ghcr.io/juneix/embyx
    # image: juneix/embyx # Docker Hub Mirror
    container_name: embyx
    restart: unless-stopped
    network_mode: host
    environment:
      - APP_LANG=en # English Version
      - APP_PORT=8090 # Access Port
```


## ❤️ Support & Community

If EmbyX made your life easier, feel free to chip in or drop by the community. Appreciate the love!

| Support | Community |
| :--- | :--- |
| [![Buy Me a Coffee](https://img.shields.io/badge/Ko--fi-Support%20Me-FF5E5B?style=for-the-badge&logo=kofi&logoColor=white)](https://ko-fi.com/juneixtse) | [![Telegram Channel](https://img.shields.io/badge/Telegram-Join%20Channel-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/juneix_en) |
| [![Donate with PayPal](https://img.shields.io/badge/PayPal-Donate-00457C?style=for-the-badge&logo=paypal&logoColor=white)](https://paypal.me/juneixtse) | [![X (Twitter)](https://img.shields.io/badge/X-Follow%20Me-000000?style=for-the-badge&logo=x&logoColor=white)](https://x.com/juneix_tse) |


## 🌟 Star History

[![Star History Chart](https://api.star-history.com/svg?repos=juneix/embyx&type=Date)](https://star-history.com/#juneix/embyx&Date)


## 📝 License

MIT License — use it, tweak it, PRs and Issues welcome.

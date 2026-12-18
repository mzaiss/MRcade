# MRcade

Mixed reality arcade games and k-space visualizations.

Live demo: [https://mzaiss.github.io/MRcade/](https://mzaiss.github.io/MRcade/)

Open [index.html](./index.html) for the local portal.

## Apps

### [Kemojis](https://mzaiss.github.io/MRcade/kemojis/)

<a href="https://mzaiss.github.io/MRcade/kemojis/"><img src="kemojis/thumbnail.gif" alt="Kemojis" width="270" align="right"></a>

Emoji-to-FFT playground. Pick an emoji, mask k-space, and watch the reconstruction update. Optional phone tilt steers Curl mode over the local network.

Offline: open `kemojis/index.html`. Phone controller: see [kemojis/README.md](./kemojis/README.md) and run `py run_server.py` from that folder.

<br clear="both">

### [Kartist](https://mzaiss.github.io/MRcade/kartist/)

<a href="https://mzaiss.github.io/MRcade/kartist/"><img src="kartist/thumbnail.gif" alt="Kartist" width="270" align="right"></a>

Vector shape editor with a live RGB k-space view. Add presets (including a simple brain), draw strokes, move shapes, set size, thickness, fill, and color. Toggle rotate for 1° per calculation. Display magnitude as linear, flat log, log, or deep log.

Open `kartist/index.html`. No server required.

<br clear="both">

## Requirements

- A current desktop browser
- For Kemojis phone tilt: Python 3.9+ on the computer, and a phone on the same Wi-Fi

## License

Open source. See [LICENSE](./LICENSE).

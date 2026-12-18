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

### [Excite!](https://mzaiss.github.io/MRcade/excite/)

<a href="https://mzaiss.github.io/MRcade/excite/"><img src="excite/thumbnail.gif" alt="Excite!" width="270" align="right"></a>

Lab-frame excitation. A spin precesses at ω₀ and you fire three 30° pulses. Each pulse is a single-lobe sinc lasting 0.1/ω₀, so the flip gathers at the peak. Time them on the same phase so they add to a 90° flip. The score is that flip angle, shown to five digits. The closest one to 90° in the current session is the high score. Levels run 0.25 Hz, 0.50 Hz, 0.75 Hz, and so on. Choose a level. It stays until you pick another.

Open `excite/index.html`. No server required. Space fires a pulse.

<br clear="both">

### [AIR](https://mzaiss.github.io/MRcade/air/)

<a href="https://mzaiss.github.io/MRcade/air/"><img src="air/thumbnail.gif" alt="AIR" width="270" align="right"></a>

Attenuated inversion recovery on one axial slice of a BrainWeb brain. Invert, watch magnitude and phase recover, and excite when CSF crosses zero. Phase is π or 0 and flips at the null. The score runs from 000 to 999. 999 is a perfect CSF null. The plot and the TI stay blank until you excite.

Open `air/index.html`. No server required. I inverts. Space excites.

<br clear="both">

## Requirements

- A current desktop browser
- For Kemojis phone tilt: Python 3.9+ on the computer, and a phone on the same Wi-Fi

## License

Open source. See [LICENSE](./LICENSE).

# ASCII Rose

Even beauty bleeds. A rose grows out of its own source code, opens over black water and lets one drop fall.

![The code swirls into a bud and the rose opens](media/bloom.gif)

Everything you see is made of text characters. The flower is real 3D: 40 petals with shadows, veins and dew, mirrored in moving water. It is drawn from scratch in plain JavaScript, then every cell is replaced by the character whose shape fits it best.

![The bud, the open rose, the crown of the drop, the last view](media/scenes.png)

**[Watch the full video with sound](https://github.com/FpvPrince/ascii-rose/releases/latest)** (1080x1920, 18.6 seconds, loops)

![A drop falls into the water and raises a crown](media/drop.gif)

## Run it in your terminal

You need [Node.js](https://nodejs.org) 18 or newer. There is nothing else to install.

```sh
git clone https://github.com/FpvPrince/ascii-rose.git
cd ascii-rose
node rose.js
```

On Windows you can also double-click `rose.cmd`: it opens the show full screen in Windows Terminal.

Make the window large and the text small (`Ctrl` and minus) for a sharper picture. The terminal must support 24-bit colour.

| Key | What it does |
| --- | --- |
| `Space` | pause |
| `R` | from the beginning |
| `Q` or `Esc` | quit |

## Render the video

`video.js` renders the same scene with smaller characters and more detail, and synthesizes the sound. You also need [FFmpeg](https://ffmpeg.org) 7 or newer on your PATH.

```sh
node video.js
node video.js --stills 5 8.6 11.4
```

The first command writes `rose.mp4`, the second one saves single frames as PNG. The font is Consolas Bold on Windows and DejaVu Sans Mono Bold on Linux; set the `FONT` environment variable to use another monospace font.

The story, the camera path and the drops are the constants at the top of `rose.js`.

## License

[MIT](LICENSE)

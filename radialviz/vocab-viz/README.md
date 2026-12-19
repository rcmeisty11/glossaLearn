# GlossaLearn frontend

React and D3, built with Vite. Cloudflare Pages builds this folder on every push to `main`.

```bash
npm install
npm run dev       # http://localhost:5173, expects the API on http://127.0.0.1:8080
npm run build     # main app and embeddable widget, using the live API
npm run lint
```

To build against another API, set `VITE_API_BASE`:

```bash
VITE_API_BASE=http://127.0.0.1:8080 npm run build
```

| File | Purpose |
|------|---------|
| `src/App.jsx` | Layout, data fetching, word list, detail panel, and superuser tools |
| `src/WordTree.jsx`, `src/WordTree.css` | The word-family tree |
| `src/morphology.js` | Groups the words of a family by their parts |
| `src/wordParts.jsx` | Shows the parts of a word and the steps it was built in |
| `src/EmbedSunburst.jsx`, `widget.html` | The embeddable widget |

See the [main README](../README.md) for the API, the databases, and how word families are built.

# Human White Adipocyte & Cancer 3D Simulation

Interactive WebGL / Three.js 3D simulation of human white fat cells (adipocytes) inside a clothed 55-year-old Black male anatomical reference model.

## Run Locally

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

Then open http://127.0.0.1:8765/ in your browser.

## Attribution

- Anatomy: BodyParts3D © The Database Center for Life Science (CC BY 4.0), adapted via [open-anatomy-3d](https://github.com/MervinR07/open-anatomy-3d) (CC BY 4.0). See [`ATTRIBUTION.md`](ATTRIBUTION.md).

## Extending With Additional Cell Types

All cellular phenotypes are defined in [`src/cells/CellTypes.js`](src/cells/CellTypes.js) and simulated in typed Structure-of-Arrays buffers in [`src/cells/CellSimulation.js`](src/cells/CellSimulation.js), making it straightforward to add new cell types (e.g., skeletal myocytes, macrophages, endothelial cells) in future iterations.

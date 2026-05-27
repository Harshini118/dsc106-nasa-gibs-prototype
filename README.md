# NASA GIBS Layer Explorer

DSC 106 initial prototype for **What Can NASA's Satellite Layers Reveal About Earth?**

This is a static D3 prototype built for GitHub Pages. It uses NASA Global Imagery Browse Services metadata to sketch the project's main visual structure:

- dataset category bar chart
- earth-system distribution chart
- layer name length histogram
- longest layer-name table
- layer complexity scatter plot
- category bubble visualization
- live WMS map preview for selected layers

## Run Locally

```bash
python3 scripts/build_gibs_data.py
python3 -m http.server 8000
```

Open `http://localhost:8000`.

## Publish With GitHub Pages

1. Create a public GitHub repository, for example `dsc106-nasa-gibs-prototype`.
2. Upload or push the contents of this folder.
3. In the repo, go to **Settings -> Pages**.
4. Set **Source** to `Deploy from a branch`, then choose `main` and `/root`.
5. Submit the GitHub Pages URL on Gradescope.

## Data Source

NASA Global Imagery Browse Services WMS capabilities endpoint:

https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetCapabilities

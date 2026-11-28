# FLOW Bangkok

FLOW is a local, cross-platform mobility analysis console for Greater Bangkok. It combines satellite imagery, an OpenStreetMap road network, public street cameras and a deterministic traffic model.

## Run FLOW

Install Node.js 22 LTS or newer. On Windows, double-click **START-FLOW.cmd**. On macOS or Linux, run **./run.sh**.

To start from a terminal on any platform:

~~~shell
npm ci
npm start
~~~

Open **http://127.0.0.1:4173** in a WebGL-enabled browser such as Edge, Chrome or Firefox. The server binds to this computer only. The road map, model and analysis work offline after dependencies are installed. Satellite imagery and public camera viewing need internet access.

## Use the console

- **Satellite**, **Night** and **Roads** change the basemap. **Tilt map** adds an oblique view. **Full metro** fits the extent of the road extract.
- **District issues** places clickable scores across the metro. Click a district for the contributing points, nearby camera and highest-pressure road. Click a road to inspect its OpenStreetMap source, then test a closure, obstruction or dispatch from that approach.
- **Select map area** takes two corner clicks. The desk recalculates its rankings using road segments inside the rectangle. **Clear area** restores the metro scope.
- **Ask FLOW** uses the displayed model state. Try **Compare Asok and Bang Na**, **Rank flood closures**, **What is driving pressure in Chatuchak?**, or **Nearest camera to Asok**.
- **Cameras** opens the public camera list. Video pins open provider details. Press **Play public video** for an embedded webcam, or **Open publisher**. The highway CCTV directory opens the agency’s viewer with provider timestamps.
- **Flood**, **Safety**, **Emergency**, **Schools** and **Lab** provide model controls. The demo runs automatically with an option to skip to the next act. **Compare plans** forks the same scenario into five trials and displays measured effects, including outcomes that worsen.

## Data and methodology

FLOW imports 36,187 directed links from a 27 November 2026 OpenStreetMap snapshot, including arterials, tertiary roads and selected local approaches. The model groups them into 15 geographic analysis areas. Those areas are proximity groups. Apple Maps was specific to the earlier macOS application. The browser version uses Esri World Imagery as a basemap and local OpenStreetMap geometry for the road overlay and routing.

The JavaScript simulation runs in a Web Worker. Vehicle positions, queues, closures and pickup demand are synthetic. The simulation uses four-second steps, keeps mutually exclusive signal phases with an all-red clearance, and recalculates routes when access changes. The deterministic analyst scores districts from queueing, congestion, access loss and modelled safety risk. Public camera footage remains separate from the model.

The map-first workflow, layered controls, camera handoff and geographic analysis are inspired by [God’s Eye View](https://github.com/bilawalsidhu/gods-eye-view). FLOW implements its own Bangkok-focused application. More about sources, coverage and usage terms is in [DATA_SOURCES.md](DATA_SOURCES.md).

## Verification

Run **npm test** for browser-engine regression tests covering the real road extract, cross-city routing, closures, distributed flooding, school selection, deterministic demand, the analyst and matched trials.

The browser application is in **web/**. The earlier Swift implementation remains in **Sources/**, alongside the shared OpenStreetMap extract. Use **scripts/extract-bangkok.py** with pyosmium and a Geofabrik Thailand PBF to regenerate that extract.
